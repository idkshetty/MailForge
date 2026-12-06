import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getDatabase, ref, onValue } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';
import { createOperations } from './operations.js';

const firebaseApp = initializeApp({
  apiKey: 'AIzaSyAFq_xEz1-jNlpxuOBVwAYTpJFNsaSBviI',
  authDomain: 'verified-dc652.firebaseapp.com',
  databaseURL: 'https://verified-dc652-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'verified-dc652',
  appId: '1:801098533735:web:202a54b49d651424d13dc2'
});
const auth = getAuth(firebaseApp);
const db = getDatabase(firebaseApp);
const $ = id => document.getElementById(id);
const views = ['overview', 'compose', 'templates', 'activity', 'storefront', 'system', 'settings'];

let discovery = null;
let discoveryReadError = null;
let unsubscribeDiscovery = null;
let authGeneration = 0;
let serverState = null;
let activeView = 'overview';
let toastTimer = 0;
let pendingOAuthCallback = window.__mailForgeOAuthCallback || null;
let oauthCallbackInFlight = false;
let composeJobId = crypto.randomUUID();
const operations = createOperations({api,toast,discovery:()=>discovery,isSignedIn:()=>Boolean(auth.currentUser)});
delete window.__mailForgeOAuthCallback;

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = value == null ? '' : String(value);
}

function toast(message, isError = false) {
  const element = $('toast');
  element.textContent = message;
  element.classList.toggle('toast-error', isError);
  element.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('is-visible'), 4200);
}

function friendlyError(error) {
  const code = error?.code || '';
  if (code === 'auth/unauthorized-domain') return 'This website is not listed in Firebase Authentication authorized domains.';
  if (code === 'auth/popup-blocked') return 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.';
  if (code === 'auth/popup-closed-by-user') return 'The sign-in window was closed before it finished.';
  if (code === 'auth/network-request-failed') return 'Network connection failed. Check your internet connection and try again.';
  return error?.message || 'Something went wrong. Please try again.';
}

function bytesFromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function verifyDiscovery(record) {
  if (!record || typeof record !== 'object') {
    throw new Error('No Pi status has been published. Check the discovery service on your Pi.');
  }
  if (record.status !== 'online') {
    throw new Error('The Pi reports that its backend or ngrok tunnel is offline.');
  }
  if (!Number.isSafeInteger(record.updated_at) || record.updated_at <= 0) {
    throw new Error('The Pi status has an invalid timestamp. Update the discovery service.');
  }
  const age = Date.now() - record.updated_at;
  if (age < -90000) {
    throw new Error('The Pi status is dated in the future. Check automatic time sync on the Pi and this computer.');
  }
  if (age > 90000) {
    throw new Error('The Pi status is over 90 seconds old. Check its discovery service and automatic time sync.');
  }
  const endpoint = new URL(record.backend_url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
    throw new Error('The signed server address is invalid.');
  }
  const pemResponse = await fetch('./discovery_public.pem', { cache: 'no-store' });
  if (!pemResponse.ok) throw new Error('The discovery verification key is missing.');
  const pem = await pemResponse.text();
  const publicKey = await crypto.subtle.importKey(
    'spki',
    bytesFromBase64(pem.replace(/-----[^-]+-----|\s/g, '')),
    { name: 'Ed25519' },
    false,
    ['verify']
  );
  const payload = {
    backend_url: record.backend_url,
    status: record.status,
    updated_at: record.updated_at,
    version: record.version
  };
  const valid = await crypto.subtle.verify(
    'Ed25519',
    publicKey,
    bytesFromBase64(record.signature),
    new TextEncoder().encode(JSON.stringify(payload))
  );
  if (!valid) throw new Error('The server signature could not be verified. Publish the discovery public key from your Pi.');
  return endpoint.origin;
}

async function api(path, method = 'GET', body) {
  if (discoveryReadError) throw discoveryReadError;
  const origin = await verifyDiscovery(discovery);
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to MailForge first.');
  const token = await user.getIdToken();
  const response = await fetch(origin + '/api/' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      'ngrok-skip-browser-warning': 'true'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let result = {};
  try { result = await response.json(); } catch { /* handled below */ }
  if (!response.ok) {
    const detail = typeof result.detail === 'string' ? result.detail : '';
    const message = response.status === 401
      ? 'MailForge did not authorize this Google account. Check the configured owner UID.'
      : response.status === 429
        ? detail || 'MailForge has reached its sending limit. Try again later.'
        : response.status >= 500
          ? 'MailForge server error. Check the backend logs on your Raspberry Pi.'
          : detail || 'MailForge API error (' + response.status + ').';
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return result;
}

function setServerStatus(kind, label, detail) {
  if (kind === 'offline') operations.unavailable(detail);
  const dot = $('serverDot');
  dot.className = 'status-dot ' + (kind === 'online' ? '' : kind === 'offline' ? 'status-dot-bad' : 'status-dot-wait');
  setText('serverLabel', label);
  setText('serverDetail', detail);
  setText('settingsDiscovery', kind === 'online' ? 'Verified' : kind === 'offline' ? 'Unavailable' : 'Checking');
  $('settingsDiscovery').style.color = kind === 'online' ? 'var(--green)' : kind === 'offline' ? 'var(--red)' : '';
}

function setQueueControls(paused) {
  if (paused === undefined || paused === null) {
    setText('queueState', 'Waiting for server');
    setText('queueStateDetail', 'The Pi must be online to queue or send messages.');
    $('queueStateDot').className = 'status-dot status-dot-bad';
    $('resume').disabled = true;
    $('pause').disabled = true;
    return;
  }
  setText('queueState', paused ? 'Sending is paused' : 'Sending is enabled');
  setText('queueStateDetail', paused ? 'Automatic sends are paused. Individually released storefront messages can still send.' : 'The Pi sends due queued messages. Storefront emails held for review stay held.');
  $('queueStateDot').className = 'status-dot ' + (paused ? 'status-dot-wait' : '');
  $('resume').disabled = !paused;
  $('pause').disabled = paused;
}

function safeDate(seconds) {
  if (!seconds) return 'Ready to send';
  const date = new Date(Number(seconds) * 1000);
  return Number.isNaN(date.getTime()) ? 'Scheduled' : date.toLocaleString();
}

function statusName(status) {
  const names = {
    held: 'Awaiting review',
    queued: 'Queued',
    sending: 'Sending',
    sent: 'Accepted by Gmail',
    uncertain: 'Check Gmail before retrying',
    failed: 'Failed',
    cancelled: 'Cancelled'
  };
  return names[status] || status || 'Unknown';
}

function statusClass(status) {
  if (status === 'sent') return 'job-state-sent';
  if (status === 'failed' || status === 'uncertain') return 'job-state-failed';
  if (status === 'queued') return 'job-state-queued';
  return '';
}

function addActivityRow(parent, job, compact = false) {
  const article = document.createElement('article');
  article.className = 'activity-row';
  const icon = document.createElement('span');
  icon.className = 'activity-symbol';
  icon.textContent = job.status === 'sent' ? '✓' : job.status === 'failed' ? '!' : '↗';
  const copy = document.createElement('span');
  copy.className = 'activity-copy';
  const primary = document.createElement('strong');
  primary.textContent = job.recipient || 'Message';
  const secondary = document.createElement('small');
  secondary.textContent = (job.subject || 'No subject') + ' · ' + statusName(job.status);
  copy.append(primary, secondary);
  const time = document.createElement('time');
  time.className = 'activity-time';
  time.textContent = safeDate(job.finished || job.due);
  article.append(icon, copy, time);
  parent.append(article);
  if (!compact && job.error) {
    const error = document.createElement('small');
    error.className = 'job-error';
    error.textContent = job.error;
    article.append(error);
  }
}

function renderAccounts(accounts) {
  const sender = $('composeFrom');
  const selected = sender.value;
  sender.replaceChildren();
  if (!accounts.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Connect a Gmail account first';
    sender.append(option);
    sender.disabled = true;
    setText('overviewAccount', 'Not connected');
    setText('overviewAccountFoot', 'Connect with Google to get started');
    setText('connectionAddress', 'No Gmail account connected');
    setText('connectionDetail', 'Connect the Gmail account you want MailForge to send from.');
    setText('connectionState', 'Not connected');
    $('connectionState').className = 'state-tag state-tag-neutral';
    setText('composeFromBadge', 'From · Gmail not connected');
    const pillDot = $('gmailPill').querySelector('.status-dot');
    if (pillDot) pillDot.className = 'status-dot status-dot-off';
    const pillText = $('gmailPill').querySelector('span:last-child');
    if (pillText) pillText.textContent = 'Gmail not connected';
    $('disconnectGmail').hidden = true;
    $('settingsDisconnect').hidden = true;
    setText('settingsGmail', 'Not connected');
    $('settingsGmail').style.color = 'var(--muted)';
    $('queueButton').disabled = true;
    setText('composeHint', 'Connect Gmail before adding messages to the queue.');
    return;
  }

  sender.disabled = false;
  accounts.forEach(account => {
    const option = document.createElement('option');
    option.value = account.id;
    option.textContent = account.address + (account.provider ? ' · ' + account.provider : '');
    sender.append(option);
  });
  if (accounts.some(account => account.id === selected)) sender.value = selected;
  const first = accounts.find(account => account.id === sender.value) || accounts[0];
  setText('overviewAccount', accounts.length === 1 ? first.address : accounts.length + ' Gmail accounts');
  setText('overviewAccountFoot', 'Connected through Gmail API');
  setText('connectionAddress', first.address);
  setText('connectionDetail', accounts.length === 1 ? 'MailForge is authorized to send as this account.' : accounts.length + ' accounts connected · select a sender when composing.');
  setText('connectionState', 'Connected');
  $('connectionState').className = 'state-tag state-tag-good';
  setText('composeFromBadge', 'From · ' + first.address);
  const pill = $('gmailPill');
  const pillText = pill.querySelector('span:last-child');
  if (pillText) pillText.textContent = accounts.length === 1 ? first.address : accounts.length + ' Gmail accounts connected';
  const pillDot = pill.querySelector('.status-dot');
  if (pillDot) pillDot.className = 'status-dot';
  $('disconnectGmail').hidden = false;
  $('settingsDisconnect').hidden = false;
  setText('settingsGmail', accounts.map(account => account.address).join(', '));
  $('settingsGmail').style.color = 'var(--green)';
  $('queueButton').disabled = false;
  setText('composeHint', 'Your message is encrypted before it is saved on the server.');
}

function renderJobs(jobs = []) {
  const list = $('jobs');
  list.replaceChildren();
  if (!jobs.length) {
    const empty = document.createElement('div');
    empty.className = 'jobs-empty';
    empty.textContent = 'Nothing queued yet. Compose a message to get started.';
    list.append(empty);
  }
  for (const job of jobs) {
    const row = document.createElement('article');
    row.className = 'job-row';
    const recipient = document.createElement('strong');
    recipient.className = 'job-recipient';
    recipient.textContent = job.recipient || '—';
    const subject = document.createElement('span');
    subject.className = 'job-subject';
    subject.textContent = job.subject || 'No subject';
    const date = document.createElement('time');
    date.className = 'job-date';
    date.textContent = safeDate(job.finished || job.due);
    const status = document.createElement('span');
    status.className = 'job-state ' + statusClass(job.status);
    const dot = document.createElement('i');
    dot.className = 'status-dot';
    const statusText = document.createElement('span');
    statusText.textContent = statusName(job.status);
    status.append(dot, statusText);
    const action = document.createElement('span');
    action.className = 'job-action';
    let errorDetail = null;
    if (job.status === 'queued' || job.status === 'held') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Cancel';
      cancel.setAttribute('aria-label', 'Cancel queued email to ' + (job.recipient || 'recipient'));
      cancel.addEventListener('click', () => run(async () => {
        const result = await api('jobs/' + encodeURIComponent(job.id), 'DELETE');
        toast(result.cancelled
          ? 'Queued email cancelled.'
          : 'This email has started sending or already finished and cannot be cancelled.');
        await refresh();
      }));
      action.append(cancel);
    } else if (job.error) {
      const detailsButton = document.createElement('button');
      detailsButton.type = 'button';
      detailsButton.textContent = 'Details';
      detailsButton.setAttribute('aria-expanded', 'false');
      errorDetail = document.createElement('p');
      errorDetail.id = 'job-error-' + job.id;
      errorDetail.className = 'job-error-detail';
      errorDetail.hidden = true;
      errorDetail.textContent = job.error;
      detailsButton.setAttribute('aria-controls', errorDetail.id);
      detailsButton.addEventListener('click', () => {
        errorDetail.hidden = !errorDetail.hidden;
        detailsButton.setAttribute('aria-expanded', String(!errorDetail.hidden));
        detailsButton.textContent = errorDetail.hidden ? 'Details' : 'Hide details';
      });
      action.append(detailsButton);
    }
    row.append(recipient, subject, date, status, action);
    if (errorDetail) row.append(errorDetail);
    list.append(row);
  }
  const queued = jobs.filter(job => job.status === 'queued').length;
  setText('overviewQueued', String(queued));
  $('queuedBadge').hidden = queued === 0;
  setText('queuedBadge', String(queued));
  const sent = jobs.filter(job => job.status === 'sent').length;
  setText('overviewSent', String(sent));
  setText('overviewSentFoot', 'Accepted by Gmail · ' + sent + ' in recent history');
  const activity = $('overviewActivity');
  activity.replaceChildren();
  const recent = jobs.slice(0, 4);
  if (!recent.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state compact';
    const icon = document.createElement('span');
    icon.className = 'empty-icon';
    icon.textContent = '↗';
    const title = document.createElement('p');
    title.textContent = 'No email activity yet';
    const note = document.createElement('small');
    note.textContent = 'Your messages will appear here.';
    empty.append(icon, title, note);
    activity.append(empty);
  } else {
    recent.forEach(job => addActivityRow(activity, job, true));
  }
  const fullActivity = $('activityItems');
  if (fullActivity) {
    fullActivity.replaceChildren();
    jobs.slice(0, 50).forEach(job => addActivityRow(fullActivity, job));
  }
}

function renderTemplates(templates = []) {
  const list = $('templates');
  list.replaceChildren();
  setText('templateCount', String(templates.length));
  if (!templates.length) {
    const empty = document.createElement('div');
    empty.className = 'jobs-empty';
    empty.textContent = 'No templates yet. Create one to keep a reusable message here.';
    list.append(empty);
    return;
  }
  templates.forEach(template => {
    const card = document.createElement('article');
    card.className = 'template-card';
    const head = document.createElement('div');
    head.className = 'template-card-head';
    const title = document.createElement('h3');
    title.textContent = template.name;
    const subject = document.createElement('p');
    subject.className = 'template-subject';
    subject.textContent = template.subject;
    const preview = document.createElement('p');
    preview.className = 'template-preview';
    preview.textContent = template.body;
    const actions = document.createElement('div');
    actions.className = 'template-card-actions';
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'text-button';
    use.textContent = 'Use template →';
    use.addEventListener('click', () => {
      $('compose').elements.subject.value = template.subject;
      $('compose').elements.body.value = template.body;
      composeJobId = crypto.randomUUID();
      navigate('compose');
      toast('Template added to the composer. Personalize it before sending.');
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-button danger-text';
    remove.textContent = 'Delete';
    remove.addEventListener('click', () => run(async () => {
      if (!confirm('Delete the template "' + template.name + '"?')) return;
      await api('templates/' + encodeURIComponent(template.id), 'DELETE');
      toast('Template deleted.');
      await refresh();
    }));
    actions.append(use, remove);
    head.append(title);
    card.append(head, subject, preview, actions);
    list.append(card);
  });
}

async function refresh() {
  const generation = authGeneration;
  const userId = auth.currentUser?.uid;
  try {
    const state = await api('state');
    if (!userId || generation !== authGeneration || auth.currentUser?.uid !== userId) return null;
    serverState = state;
    setServerStatus('online', 'Pi server online', 'Verified · signed connection');
    setText('settingsApi', 'Online');
    $('settingsApi').style.color = 'var(--green)';
    renderAccounts(state.accounts || []);
    renderJobs(state.jobs || []);
    renderTemplates(state.templates || []);
    setQueueControls(Boolean(state.paused));
    if (state.counts) {
      setText('overviewSent', state.counts.sent || 0);
      setText('overviewSentFoot', 'Accepted by Gmail · all retained history');
      setText('overviewQueued', state.counts.queued || 0);
      setText('queuedBadge', state.counts.queued || 0);
      $('queuedBadge').hidden = !state.counts.queued;
    }
    operations.refresh();
    return state;
  } catch (error) {
    if (!userId || generation !== authGeneration || auth.currentUser?.uid !== userId) return null;
    serverState = null;
    setServerStatus('offline', 'Pi server unavailable', error.message);
    setText('settingsApi', 'Unavailable');
    $('settingsApi').style.color = 'var(--red)';
    renderAccounts([]);
    renderJobs([]);
    renderTemplates([]);
    setQueueControls(undefined);
    throw error;
  }
}

async function refreshFromDiscovery(generation) {
  try {
    await verifyDiscovery(discovery);
    if (generation !== authGeneration) return;
    setServerStatus('online', 'Pi server discovered', 'Checking the authenticated API');
    await finishGmailOAuthCallback();
    await refresh();
  } catch (error) {
    if (generation !== authGeneration) return;
    setServerStatus('offline', 'Pi server unavailable', error.message);
    setText('settingsApi', 'Unavailable');
    $('settingsApi').style.color = 'var(--red)';
    renderAccounts([]);
    renderJobs([]);
    renderTemplates([]);
    setQueueControls(undefined);
  }
}

async function finishGmailOAuthCallback() {
  if (!pendingOAuthCallback || oauthCallbackInFlight) return;
  if (!pendingOAuthCallback.state) {
    pendingOAuthCallback = null;
    toast('Google returned an incomplete sign-in response.', true);
    return;
  }
  oauthCallbackInFlight = true;
  try {
    await api('auth/google/callback', 'POST', pendingOAuthCallback);
    pendingOAuthCallback = null;
    toast('Gmail connected. Your refresh token is encrypted on the Pi.');
  } catch (error) {
    if (error.status) {
      pendingOAuthCallback = null;
      toast(friendlyError(error), true);
    }
  } finally {
    oauthCallbackInFlight = false;
  }
}

async function startGmailConnect() {
  const returnTo = window.location.origin + window.location.pathname;
  const result = await api('auth/google/start', 'POST', { return_to: returnTo });
  const destination = new URL(result.authorization_url);
  if (destination.protocol !== 'https:' || destination.origin !== 'https://accounts.google.com' ||
      destination.pathname !== '/o/oauth2/v2/auth') {
    throw new Error('MailForge returned an invalid Google authorization address.');
  }
  window.location.assign(destination.href);
}

async function disconnectGmail() {
  const accounts = serverState?.accounts || [];
  if (!accounts.length) return;
  const selectedId = $('composeFrom').value;
  const account = accounts.find(item => item.id === selectedId) || accounts[0];
  if (!confirm('Disconnect ' + account.address + ' from MailForge? Queued emails will be cancelled. An email already being sent cannot be recalled.')) return;
  const result = await api('accounts/' + encodeURIComponent(account.id), 'DELETE');
  toast(result.provider_revocation_confirmed
    ? 'Gmail account disconnected and the provider token revoked.'
    : 'MailForge removed the saved token, but could not confirm Google revocation. Check your Google Account connections.', !result.provider_revocation_confirmed);
  await refresh();
}

async function run(action) {
  try {
    await action();
  } catch (error) {
    const message = friendlyError(error);
    toast(message, true);
    if (error?.message) setText('authMessage', message);
  }
}

function navigate(name) {
  if (!views.includes(name)) return;
  activeView = name;
  operations.setView(name);
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('is-visible', view.id === 'view-' + name));
  document.querySelectorAll('.nav-item[data-view]').forEach(button => {
    const active = button.dataset.view === name;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  setText('topViewName', document.querySelector('#view-' + name)?.dataset.title || name);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$('login').addEventListener('click', () => run(async () => {
  $('login').disabled = true;
  setText('authMessage', 'Opening Google sign-in…');
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } finally {
    $('login').disabled = false;
  }
}));
$('logout').addEventListener('click', () => run(() => signOut(auth)));
$('settingsLogout').addEventListener('click', () => run(() => signOut(auth)));
document.querySelector('.brand').addEventListener('click', event => {
  event.preventDefault();
  navigate('overview');
});

document.querySelectorAll('.nav-item[data-view]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.go)));
document.querySelectorAll('[data-connect-gmail]').forEach(button => button.addEventListener('click', () => run(startGmailConnect)));
$('connectGmail').addEventListener('click', () => run(startGmailConnect));
$('disconnectGmail').addEventListener('click', () => run(disconnectGmail));
$('settingsDisconnect').addEventListener('click', () => run(disconnectGmail));
$('compose').addEventListener('input', () => { composeJobId = crypto.randomUUID(); });
$('compose').addEventListener('change', () => { composeJobId = crypto.randomUUID(); });
$('composeFrom').addEventListener('change', () => {
  const selected = serverState?.accounts?.find(account => account.id === $('composeFrom').value);
  if (selected) setText('composeFromBadge', 'From · ' + selected.address);
});
[$('topRefresh'), $('sidebarRefresh'), $('refreshActivity'), $('settingsRefresh')].forEach(button => button.addEventListener('click', () => run(refresh)));
$('resume').addEventListener('click', () => run(async () => {
  if (!confirm('Enable the Raspberry Pi worker to send due messages from the queue?')) return;
  await api('pause/false', 'POST');
  toast('Sending enabled. Review queued messages in Queue & activity.');
  await refresh();
}));
$('pause').addEventListener('click', () => run(async () => {
  await api('pause/true', 'POST');
  toast('Sending paused. An email already in progress may still finish.');
  await refresh();
}));

$('sendMode').addEventListener('change', event => {
  const scheduled = event.target.value === 'schedule';
  $('scheduleDue').hidden = !scheduled;
  $('scheduleDue').required = scheduled;
  if (scheduled) {
    const min = new Date(Date.now() + 60000);
    min.setMinutes(min.getMinutes() - min.getTimezoneOffset());
    $('scheduleDue').min = min.toISOString().slice(0, 16);
  } else {
    $('scheduleDue').value = '';
  }
});

$('compose').addEventListener('submit', event => {
  event.preventDefault();
  const formElement = event.currentTarget;
  run(async () => {
    if (!serverState) throw new Error('Connect to your Raspberry Pi backend before queuing email.');
    if (!(serverState.accounts || []).length) throw new Error('Connect your Gmail account first.');
    const form = new FormData(formElement);
    const scheduled = form.get('sendMode') === 'schedule';
    const dueValue = String(form.get('due') || '');
    const due = scheduled ? new Date(dueValue).getTime() / 1000 : 0;
    if (scheduled && (!Number.isFinite(due) || due <= Date.now() / 1000)) {
      throw new Error('Choose a future time for the scheduled email.');
    }
    const button = $('queueButton');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await api('jobs', 'POST', {
        id: composeJobId,
        account: String(form.get('account')),
        recipient: String(form.get('recipient')).trim(),
        subject: String(form.get('subject')).trim(),
        body: String(form.get('body')),
        due
      });
    } finally {
      button.disabled = false;
    }
    formElement.reset();
    composeJobId = crypto.randomUUID();
    $('scheduleDue').hidden = true;
    toast(scheduled ? 'Email added to the scheduled queue.' : 'Email queued. Sending is paused until you enable it.');
    navigate('activity');
    await refresh();
  });
});

$('template').addEventListener('submit', event => {
  event.preventDefault();
  const formElement = event.currentTarget;
  run(async () => {
    const form = new FormData(formElement);
    await api('templates', 'POST', {
      name: String(form.get('name')).trim(),
      subject: String(form.get('subject')).trim(),
      body: String(form.get('body'))
    });
    formElement.reset();
    toast('Template saved on your Raspberry Pi.');
    await refresh();
  });
});

onAuthStateChanged(auth, user => {
  operations.clear();
  authGeneration += 1;
  const generation = authGeneration;
  if (unsubscribeDiscovery) unsubscribeDiscovery();
  discovery = null;
  discoveryReadError = null;
  serverState = null;
  $('authGate').hidden = Boolean(user);
  $('appShell').hidden = !user;
  if (!user) {
    setText('authMessage', 'Sign in with the Google account authorized for this MailForge server.');
    setServerStatus('offline', 'Sign in required', 'Authenticate to connect to the Pi');
    renderAccounts([]);
    renderJobs([]);
    renderTemplates([]);
    return;
  }
  const display = user.displayName || user.email || 'MailForge user';
  const email = user.email || '';
  const initial = (display.trim()[0] || 'M').toUpperCase();
  setText('userName', display);
  setText('userEmail', email);
  setText('userAvatar', initial);
  setText('settingsName', display);
  setText('settingsEmail', email);
  setText('settingsAvatar', initial);
  setText('welcomeTitle', 'Good day, ' + (display.split(/\s+/)[0] || 'there'));
  setText('authMessage', 'Signed in. Loading your MailForge workspace…');
  setServerStatus('checking', 'Checking server', 'Verifying signed connection');
  setText('settingsDiscovery', 'Checking');
  setText('settingsApi', 'Checking');
  unsubscribeDiscovery = onValue(ref(db, 'mailforge/discovery'), snapshot => {
    if (generation !== authGeneration) return;
    discoveryReadError = null;
    discovery = snapshot.val();
    refreshFromDiscovery(generation);
  }, error => {
    if (generation !== authGeneration) return;
    const denied = String(error.code).toLowerCase().includes('permission_denied');
    discoveryReadError = new Error(denied
      ? 'Firebase has not authorized this Google account to read the Pi status. Check the owner access entry, then reload.'
      : 'Could not read the Pi status from Firebase. Check your connection and reload.');
    discovery = null;
    serverState = null;
    setServerStatus('offline', denied ? 'Discovery access denied' : 'Discovery unavailable', discoveryReadError.message);
    setText('settingsApi', 'Unavailable');
    $('settingsApi').style.color = 'var(--red)';
    renderAccounts([]);
    renderJobs([]);
    renderTemplates([]);
    setQueueControls(undefined);
  });
});

setInterval(() => {
  if (!auth.currentUser) return;
  if (discovery) {
    verifyDiscovery(discovery).then(() => {
      if (!serverState) refreshFromDiscovery(authGeneration);
      else refresh().catch(() => {});
    }).catch(error => {
      serverState = null;
      setServerStatus('offline', 'Pi server unavailable', friendlyError(error));
      setQueueControls(undefined);
    });
  }
}, 15000);
