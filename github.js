'use strict';

const PlannerCore = typeof module !== 'undefined' && module.exports ? require('./core.js')
  : { emptyPlan, validLogin, parsePlan, serializePlan, MAX_PLAN_BYTES };
const REPOSITORY = 'joaoviriatosantos/personal-cockpit';

class GitHubError extends Error {
  constructor(message, status = 0, conflict = false) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
    this.conflict = conflict;
  }
}

class StaleConnectionError extends Error {}

function encodeContent(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function decodeContent(content) {
  const binary = atob(content.replace(/\s/g, ''));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

class GitHubStore {
  constructor({ fetchImpl = globalThis.fetch.bind(globalThis), onChange = () => {} } = {}) {
    this.fetch = fetchImpl;
    this.onChange = onChange;
    this.epoch = 0;
    this.token = '';
    this.pending = null;
    this.conflicted = false;
    this.controller = null;
    this.state = { status: 'disconnected', login: '', plan: null, sha: null, message: '' };
  }

  set(values) {
    this.state = { ...this.state, ...values };
    this.onChange(this.state);
  }

  guard(epoch) {
    if (epoch !== this.epoch) throw new StaleConnectionError();
  }

  disconnect() {
    this.epoch += 1;
    this.controller?.abort();
    this.token = '';
    this.pending = null;
    this.conflicted = false;
    this.set({ status: 'disconnected', login: '', plan: null, sha: null, message: '' });
  }

  async request(path, { method = 'GET', body } = {}, epoch = this.epoch) {
    this.guard(epoch);
    const sessionSignal = this.controller.signal;
    const controller = new AbortController();
    const abort = () => controller.abort();
    sessionSignal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 20000);
    try {
      const response = await this.fetch(`https://api.github.com${path}`, {
        method, cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: {
          Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      this.guard(epoch);
      let data;
      try { data = await response.json(); } catch { throw new GitHubError('GitHub returned an unreadable response. Retry after checking your connection.'); }
      this.guard(epoch);
      if (!response.ok) {
        const conflict = response.status === 409 || (response.status === 422
          && /\bsha\b|does not match|already exists/i.test(String(data.message || '')));
        const messages = {
          401: 'GitHub rejected the token. Reconnect with a valid token.',
          403: 'GitHub denied this request. Check token Contents read/write permission, repository access and API rate limits.',
          404: 'GitHub could not find this repository or file. Check token repository access.',
          409: 'The GitHub file changed since it was loaded.',
          422: conflict ? 'The GitHub file changed since it was loaded.' : 'GitHub rejected this save. Check repository rules and token permissions.',
        };
        throw new GitHubError(messages[response.status] || `GitHub request failed (${response.status}). Retry after checking GitHub availability.`, response.status, conflict);
      }
      return data;
    } catch (error) {
      this.guard(epoch);
      if (error instanceof GitHubError) throw error;
      throw new GitHubError('Could not reach GitHub. The request may have reached the server; Retry will check before saving again.');
    } finally {
      clearTimeout(timeout);
      sessionSignal.removeEventListener('abort', abort);
    }
  }

  filePath() {
    return `/repos/${REPOSITORY}/contents/data/${encodeURIComponent(this.state.login)}.json`;
  }

  async read(epoch) {
    let file;
    try {
      file = await this.request(`${this.filePath()}?ref=main`, {}, epoch);
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) {
        // A file 404 can also mean repository access was revoked.
        await this.request(`/repos/${REPOSITORY}`, {}, epoch);
        return { plan: null, sha: null };
      }
      throw error;
    }
    if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string'
      || typeof file.sha !== 'string' || !file.sha || file.size > PlannerCore.MAX_PLAN_BYTES) {
      throw new GitHubError('The plan is not a supported JSON file (maximum 1 MiB). It has not been overwritten.');
    }
    let text;
    try { text = decodeContent(file.content); } catch { throw new GitHubError('The GitHub file is not valid UTF-8 data. It has not been overwritten.'); }
    return { plan: PlannerCore.parsePlan(text, this.state.login), sha: file.sha };
  }

  async connect(token) {
    this.disconnect();
    this.token = token.trim();
    this.controller = new AbortController();
    const epoch = this.epoch;
    this.set({ status: 'connecting', message: 'Connecting to GitHub...' });
    try {
      if (!this.token) throw new GitHubError('Enter a GitHub token.');
      const user = await this.request('/user', {}, epoch);
      if (!PlannerCore.validLogin(user.login)) throw new GitHubError('GitHub returned an invalid account login.');
      this.set({ login: user.login.toLowerCase(), status: 'loading', message: 'Loading your plan...' });
      const repo = await this.request(`/repos/${REPOSITORY}`, {}, epoch);
      if (repo.permissions?.push === false) throw new GitHubError('Your account needs write access to this repository to save tasks.');
      const remote = await this.read(epoch);
      this.guard(epoch);
      if (remote.plan) this.set({ ...remote, status: 'ready', message: 'Loaded from GitHub' });
      else {
        this.pending = { plan: PlannerCore.emptyPlan(this.state.login), sha: null };
        this.set({ plan: this.pending.plan, status: 'saving', message: 'Creating your plan...' });
        await this.write(epoch);
      }
    } catch (error) { this.fail(error, epoch); }
  }

  fail(error, epoch) {
    if (error instanceof StaleConnectionError || epoch !== this.epoch) return;
    this.set({ status: 'error', message: error.message });
  }

  async write(epoch) {
    const pending = this.pending;
    const content = PlannerCore.serializePlan(pending.plan);
    const result = await this.request(this.filePath(), {
      method: 'PUT',
      body: {
        message: `Update personal plan for ${this.state.login}`,
        branch: 'main', content: encodeContent(content),
        ...(pending.sha ? { sha: pending.sha } : {}),
      },
    }, epoch);
    if (typeof result.content?.sha !== 'string' || !result.content.sha) {
      throw new GitHubError('GitHub did not confirm the saved file. Retry will check the remote plan.');
    }
    this.guard(epoch);
    this.pending = null;
    this.set({ plan: pending.plan, sha: result.content.sha, status: 'ready', message: 'Saved' });
  }

  async save(plan) {
    if (this.state.status !== 'ready') throw new GitHubError('Wait until the GitHub connection is ready before editing.');
    const normalized = PlannerCore.parsePlan(PlannerCore.serializePlan(plan), this.state.login);
    this.pending = { plan: normalized, sha: this.state.sha };
    this.set({ plan: normalized, status: 'saving', message: 'Saving...' });
    const epoch = this.epoch;
    try { await this.write(epoch); } catch (error) {
      if (error.conflict) await this.resolveConflict(epoch);
      else this.fail(error, epoch);
    }
  }

  async resolveConflict(epoch) {
    this.conflicted = true;
    this.set({ status: 'loading', message: 'Conflict: reloading the latest GitHub plan...' });
    try {
      const remote = await this.read(epoch);
      if (!remote.plan) throw new GitHubError('The remote plan was deleted. Reconnect to start again; the failed change has not been saved.');
      this.guard(epoch);
      this.pending = null;
      this.conflicted = false;
      this.set({ ...remote, status: 'ready', message: 'Conflict: loaded the latest GitHub plan. Your last change was not saved; redo it.' });
    } catch (error) { this.fail(error, epoch); }
  }

  async retry() {
    if (this.state.status !== 'error') return;
    if (!this.state.login) return this.connect(this.token);
    const epoch = this.epoch;
    if (this.conflicted) return this.resolveConflict(epoch);
    this.set({ status: 'loading', message: 'Checking the latest GitHub plan...' });
    try {
      const remote = await this.read(epoch);
      this.guard(epoch);
      if (this.pending) {
        if (remote.plan && PlannerCore.serializePlan(remote.plan) === PlannerCore.serializePlan(this.pending.plan)) {
          this.pending = null;
          this.set({ ...remote, status: 'ready', message: 'Saved' });
        } else if (remote.sha !== this.pending.sha) {
          await this.resolveConflict(epoch);
        } else {
          this.set({ status: 'saving', message: 'Saving...' });
          await this.write(epoch);
        }
      } else {
        if (!remote.plan) throw new GitHubError('The remote plan is missing. Reconnect to create a new plan.');
        this.set({ ...remote, status: 'ready', message: 'Loaded from GitHub' });
      }
    } catch (error) {
      if (error.conflict) await this.resolveConflict(epoch);
      else this.fail(error, epoch);
    }
  }

  async refresh() {
    if (this.state.status !== 'ready') return;
    const epoch = this.epoch;
    this.set({ status: 'loading', message: 'Loading your plan...' });
    try {
      const remote = await this.read(epoch);
      if (!remote.plan) throw new GitHubError('The remote plan is missing. Reconnect to create a new plan.');
      this.guard(epoch);
      this.set({ ...remote, status: 'ready', message: 'Loaded from GitHub' });
    } catch (error) { this.fail(error, epoch); }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { REPOSITORY, GitHubError, GitHubStore, encodeContent, decodeContent };
}
