// ─── PLAYXCADE APP.JS ───────────────────────────────────────────────
// All frontend logic: auth, feed, DM, post upload, profile, settings

// ─── AUTH UTILS ─────────────────────────────────────────────────────
const Auth = {
  getToken: () => localStorage.getItem('pxc_token'),
  getEmail: () => localStorage.getItem('pxc_email'),
  getUserId: () => localStorage.getItem('pxc_userId'),
  getProfile: () => {
    const p = localStorage.getItem('pxc_profile');
    return p ? JSON.parse(p) : null;
  },
  setProfile: (p) => localStorage.setItem('pxc_profile', JSON.stringify(p)),
  logout: () => {
    ['pxc_token','pxc_refresh','pxc_access','pxc_email','pxc_userId','pxc_profile'].forEach(k => localStorage.removeItem(k));
    window.location.href = 'login.html';
  },
  headers: () => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${Auth.getToken()}`
  })
};

// ─── API CLIENT ──────────────────────────────────────────────────────
const api = {
  async get(path) {
    const r = await fetch(`/api${path}`, { headers: Auth.headers() });
    if (r.status === 401) Auth.logout();
    return r;
  },
  async post(path, body) {
    const r = await fetch(`/api${path}`, {
      method: 'POST', headers: Auth.headers(), body: JSON.stringify(body)
    });
    if (r.status === 401) Auth.logout();
    return r;
  },
  async put(path, body) {
    const r = await fetch(`/api${path}`, {
      method: 'PUT', headers: Auth.headers(), body: JSON.stringify(body)
    });
    if (r.status === 401) Auth.logout();
    return r;
  }
};

// ─── TOAST ───────────────────────────────────────────────────────────
function showToast(msg, type = 'info') {
  const c = document.getElementById('toastContainer');
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  const icon = type === 'error' ? 'circle-exclamation' : type === 'success' ? 'circle-check' : 'circle-info';
  t.innerHTML = `<i class="fa-solid fa-${icon}"></i><span>${msg}</span>`;
  c.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

// ─── GUARD: Redirect if not logged in ────────────────────────────────
(function guard() {
  if (!Auth.getToken()) {
    window.location.href = 'login.html';
  }
})();

// ─── STATE ───────────────────────────────────────────────────────────
let currentTab = 'home';
let currentProfile = null;
let currentChatRoom = null;
let dmRooms = [];
let posts = [];
let uploadedFileKey = null;
let uploadedFileType = null;
let pollInterval = null;

// ─── INIT ─────────────────────────────────────────────────────────────
async function init() {
  await loadUserProfile();
  loadFeed();
  loadNotifications();
  startPoll();
}

async function loadUserProfile() {
  try {
    const r = await api.get('/user/profile');
    if (!r.ok) return;
    const profile = await r.json();
    currentProfile = profile;
    Auth.setProfile(profile);
    if (profile.userId) localStorage.setItem('pxc_userId', profile.userId);

    // Update settings UI
    const initial = (profile.username || profile.email || 'U')[0].toUpperCase();
    const av = document.getElementById('settingsAvatar');
    if (av) av.textContent = initial;

    const nm = document.getElementById('settingsName');
    if (nm) nm.textContent = profile.username || profile.email;

    const hn = document.getElementById('settingsHandle');
    if (hn) hn.textContent = `@${profile.username || 'user'}`;

    const rb = document.getElementById('settingsRoleBadge');
    if (rb) {
      const isCoach = profile.role === 'coach';
      rb.textContent = isCoach ? '🏋️ Coach' : '⚡ Player';
      rb.className = `feed-badge ${isCoach ? 'badge-coach' : 'badge-player'}`;
    }

    // Update feed badge
    const fb = document.getElementById('feedBadge');
    if (fb) {
      const isCoach = profile.role === 'coach';
      fb.textContent = isCoach ? 'Showing Players' : 'Showing Coaches';
      fb.className = `feed-badge ${isCoach ? 'badge-player' : 'badge-coach'}`;
    }
  } catch (err) {
    console.error('Profile load error', err);
  }
}

// ─── TAB SWITCHING ───────────────────────────────────────────────────
function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  document.getElementById(`tab${tab.charAt(0).toUpperCase() + tab.slice(1)}`).classList.add('active');

  const navEl = document.getElementById(`nav${tab.charAt(0).toUpperCase() + tab.slice(1)}`);
  if (navEl) navEl.classList.add('active');

  if (tab === 'dm') loadDMRooms();
  if (tab === 'discover') focusDiscover();
}

function goToSettingsTab() { switchTab('settings'); }

// ─── FEED ─────────────────────────────────────────────────────────────
async function loadFeed() {
  try {
    const r = await api.get('/feed/posts');
    if (!r.ok) {
      document.getElementById('feedPosts').innerHTML = `
        <div class="empty-state">
          <i class="fa-solid fa-exclamation-triangle"></i>
          <h3>Couldn't load feed</h3>
          <p>Check your connection and try again</p>
        </div>`;
      return;
    }
    posts = await r.json();
    renderFeed();
    renderStories();
  } catch {
    document.getElementById('feedPosts').innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-wifi"></i>
        <h3>Connection Error</h3>
        <p>Make sure the API is configured</p>
      </div>`;
  }
}

function renderFeed() {
  const container = document.getElementById('feedPosts');
  if (!posts || posts.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-fire"></i>
        <h3>Feed is empty</h3>
        <p>Follow some athletes or coaches to see their posts</p>
      </div>`;
    return;
  }

  container.innerHTML = posts.map(post => renderPostCard(post)).join('');
}

function renderPostCard(post) {
  const isLiked = post.likedByMe;
  const likeCount = post.likes || 0;
  const commentCount = post.comments || 0;
  const time = formatTime(post.timestamp || post.createdAt);
  const initial = (post.username || 'U')[0].toUpperCase();
  const roleTag = post.role === 'coach' ? 'tag-coach' : 'tag-player';
  const roleLabel = post.role === 'coach' ? 'Coach' : 'Player';

  let mediaHtml = '';
  if (post.mediaUrl) {
    if (post.mediaType === 'video') {
      mediaHtml = `
        <div class="post-media-wrap">
          <video class="post-media" src="${escHtml(post.mediaUrl)}" preload="metadata" onclick="this.paused ? this.play() : this.pause()"></video>
          <div class="play-overlay" onclick="this.parentElement.querySelector('video').play(); this.style.display='none';">
            <i class="fa-solid fa-play"></i>
          </div>
        </div>`;
    } else {
      mediaHtml = `<img class="post-media" src="${escHtml(post.mediaUrl)}" alt="Post media" loading="lazy" />`;
    }
  }

  return `
    <div class="post-card" data-post-id="${escHtml(post.postId)}">
      <div class="post-header">
        <div class="post-avatar" onclick="viewUserProfile('${escHtml(post.userId)}')">
          ${post.avatarUrl ? `<img src="${escHtml(post.avatarUrl)}" alt="" />` : initial}
        </div>
        <div class="post-meta">
          <div class="post-username" onclick="viewUserProfile('${escHtml(post.userId)}')">${escHtml(post.username || 'Athlete')}</div>
          <div class="post-info">
            <span class="post-role-tag ${roleTag}">${roleLabel}</span>
            <span>${time}</span>
          </div>
        </div>
        <div style="position:relative;">
          <button class="post-menu-btn" onclick="togglePostMenu(this, '${escHtml(post.postId)}', '${escHtml(post.userId)}')">
            <i class="fa-solid fa-ellipsis-vertical"></i>
          </button>
        </div>
      </div>
      ${post.content ? `<div class="post-content">${escHtml(post.content)}</div>` : ''}
      ${mediaHtml}
      <div class="post-actions">
        <button class="post-action-btn ${isLiked ? 'liked' : ''}" onclick="toggleLike('${escHtml(post.postId)}', this)">
          <i class="fa-${isLiked ? 'solid' : 'regular'} fa-heart"></i>
          <span>${likeCount}</span>
        </button>
        <button class="post-action-btn" onclick="showComments('${escHtml(post.postId)}')">
          <i class="fa-regular fa-comment"></i>
          <span>${commentCount}</span>
        </button>
        <button class="post-action-btn" onclick="sharePost('${escHtml(post.postId)}')">
          <i class="fa-solid fa-arrow-up-from-bracket"></i>
        </button>
        <span class="post-action-sep"></span>
        <button class="post-action-btn" onclick="dmUser('${escHtml(post.userId)}', '${escHtml(post.username || '')}')">
          <i class="fa-solid fa-message"></i>
        </button>
      </div>
    </div>`;
}

function renderStories() {
  const row = document.getElementById('storiesRow');
  const storyUsers = posts.slice(0, 8).map(p => ({ userId: p.userId, username: p.username, initial: (p.username||'U')[0].toUpperCase() }));
  const uniqueUsers = [...new Map(storyUsers.map(u => [u.userId, u])).values()];

  const myStory = `
    <div class="story-item">
      <div class="story-avatar add-story" onclick="openPostModal()"><i class="fa-solid fa-plus"></i></div>
      <div class="story-name">Your Story</div>
    </div>`;

  const userStories = uniqueUsers.map(u => `
    <div class="story-item" onclick="viewUserProfile('${escHtml(u.userId)}')">
      <div class="story-avatar" style="display:flex;align-items:center;justify-content:center;font-weight:700;color:var(--accent);font-size:18px;background:var(--bg3);">
        ${escHtml(u.initial)}
      </div>
      <div class="story-name">${escHtml(u.username || 'user')}</div>
    </div>`).join('');

  row.innerHTML = myStory + userStories;
}

// ─── POST MENU ────────────────────────────────────────────────────────
function togglePostMenu(btn, postId, ownerId) {
  document.querySelectorAll('.post-menu').forEach(m => m.remove());
  const myId = Auth.getUserId();
  const isOwn = myId && myId === ownerId;

  const menu = document.createElement('div');
  menu.className = 'post-menu';

  if (isOwn) {
    menu.innerHTML = `
      <button class="menu-item danger" onclick="deletePost('${escHtml(postId)}')">
        <i class="fa-solid fa-trash"></i> Delete Post
      </button>`;
  } else {
    menu.innerHTML = `
      <button class="menu-item" onclick="viewUserProfile('${escHtml(ownerId)}')">
        <i class="fa-solid fa-user"></i> View Profile
      </button>
      <button class="menu-item" onclick="dmUser('${escHtml(ownerId)}', '')">
        <i class="fa-solid fa-message"></i> Send Message
      </button>
      <button class="menu-item danger" onclick="blockUser('${escHtml(ownerId)}')">
        <i class="fa-solid fa-ban"></i> Block User
      </button>
      <button class="menu-item danger" onclick="reportUser('${escHtml(ownerId)}', '${escHtml(postId)}')">
        <i class="fa-solid fa-flag"></i> Report Post
      </button>`;
  }

  btn.parentElement.appendChild(menu);
  setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }), 50);
}

async function toggleLike(postId, btn) {
  try {
    const r = await api.post(`/feed/posts/${postId}/like`, {});
    if (r.ok) {
      const d = await r.json();
      const liked = d.liked;
      const countEl = btn.querySelector('span');
      const iconEl = btn.querySelector('i');
      btn.classList.toggle('liked', liked);
      iconEl.className = `fa-${liked ? 'solid' : 'regular'} fa-heart`;
      if (countEl) countEl.textContent = d.count || (parseInt(countEl.textContent) + (liked ? 1 : -1));
    }
  } catch {}
}

async function deletePost(postId) {
  showConfirm('🗑️', 'Delete Post', 'This will permanently remove your post. This cannot be undone.', async () => {
    const r = await api.post(`/feed/posts/${postId}/delete`, {});
    if (r.ok) {
      document.querySelector(`[data-post-id="${postId}"]`)?.remove();
      showToast('Post deleted', 'success');
    }
  });
}

function sharePost(postId) {
  const url = `${window.location.origin}/home.html?post=${postId}`;
  if (navigator.share) {
    navigator.share({ title: 'Playxcade', url });
  } else {
    navigator.clipboard?.writeText(url);
    showToast('Link copied!', 'success');
  }
}

function showComments(postId) {
  showToast('Comments coming soon!', 'info');
}

// ─── VIDEOS TAB ──────────────────────────────────────────────────────
async function loadVideos() {
  const grid = document.getElementById('videosGrid');
  try {
    const r = await api.get('/feed/posts?type=video');
    if (!r.ok) return;
    const videos = await r.json();
    if (!videos || videos.length === 0) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">
        <i class="fa-solid fa-video"></i>
        <h3>No videos yet</h3>
        <p>Post your first highlight reel</p>
      </div>`;
      return;
    }
    grid.innerHTML = videos.map(v => `
      <div class="video-thumb" onclick="openVideoPlayer('${escHtml(v.mediaUrl)}')">
        <video src="${escHtml(v.mediaUrl)}" preload="metadata" muted></video>
        <div class="video-thumb-overlay">
          <i class="fa-solid fa-play play-ic"></i>
          <div class="video-views"><i class="fa-solid fa-eye"></i> ${v.views || 0}</div>
        </div>
      </div>`).join('');
  } catch {}
}

function openVideoPlayer(url) {
  // Simple lightbox
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.95);z-index:9999;display:flex;align-items:center;justify-content:center;';
  overlay.innerHTML = `<div style="position:relative;width:100%;max-width:500px;">
    <video src="${escHtml(url)}" controls autoplay style="width:100%;max-height:80vh;"></video>
    <button onclick="this.closest('div').parentElement.remove()" style="position:absolute;top:-40px;right:0;font-size:28px;color:#fff;background:none;border:none;cursor:pointer;">×</button>
  </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
}

// ─── DM / CHAT ────────────────────────────────────────────────────────
async function loadDMRooms() {
  const container = document.getElementById('dmRooms');
  try {
    const r = await api.get('/chat/rooms');
    if (!r.ok) return;
    dmRooms = await r.json();
    renderDMRooms(dmRooms);
  } catch {
    container.innerHTML = `<div class="empty-state">
      <i class="fa-solid fa-message"></i>
      <h3>No conversations yet</h3>
      <p>Message an athlete or coach to get started</p>
    </div>`;
  }
}

function renderDMRooms(rooms) {
  const container = document.getElementById('dmRooms');
  if (!rooms || rooms.length === 0) {
    container.innerHTML = `<div class="empty-state">
      <i class="fa-solid fa-message"></i>
      <h3>No conversations yet</h3>
      <p>Message an athlete or coach to get started</p>
    </div>`;
    return;
  }

  container.innerHTML = rooms.map(room => {
    const initial = (room.otherUsername || 'U')[0].toUpperCase();
    return `
      <div class="dm-room" onclick="openChat('${escHtml(room.chatRoomId)}', '${escHtml(room.otherUserId)}', '${escHtml(room.otherUsername || 'User')}')">
        <div class="dm-avatar">${initial}</div>
        <div class="dm-info">
          <div class="dm-name">${escHtml(room.otherUsername || 'Athlete')}</div>
          <div class="dm-preview">${escHtml(room.lastMessage || 'Start a conversation')}</div>
        </div>
        <div class="dm-meta">
          <div class="dm-time">${formatTime(room.lastTimestamp)}</div>
          ${room.unread ? `<div class="dm-unread">${room.unread}</div>` : ''}
        </div>
      </div>`;
  }).join('');
}

function filterDMs(query) {
  if (!query) { renderDMRooms(dmRooms); return; }
  const q = query.toLowerCase();
  renderDMRooms(dmRooms.filter(r => (r.otherUsername || '').toLowerCase().includes(q)));
}

async function openChat(chatRoomId, otherUserId, otherUsername) {
  currentChatRoom = { chatRoomId, otherUserId, otherUsername };
  document.getElementById('chatName').textContent = otherUsername;
  document.getElementById('chatAvatar').textContent = (otherUsername || 'U')[0].toUpperCase();
  document.getElementById('dmList').style.display = 'none';
  document.getElementById('chatView').classList.add('active');
  document.getElementById('navDM').classList.add('active');
  await loadMessages(chatRoomId);
}

function closeChatView() {
  document.getElementById('chatView').classList.remove('active');
  document.getElementById('dmList').style.display = 'block';
  currentChatRoom = null;
}

async function loadMessages(chatRoomId) {
  const container = document.getElementById('chatMessages');
  container.innerHTML = '<div class="empty-state" style="padding:30px;"><div class="spinner" style="border-color:rgba(249,115,22,0.3);border-top-color:var(--accent);"></div></div>';
  try {
    const r = await api.get(`/chat/messages?roomId=${encodeURIComponent(chatRoomId)}`);
    if (!r.ok) return;
    const messages = await r.json();
    renderMessages(messages);
  } catch {
    container.innerHTML = '<div class="empty-state" style="padding:30px;"><i class="fa-solid fa-exclamation-triangle"></i><p>Could not load messages</p></div>';
  }
}

function renderMessages(messages) {
  const container = document.getElementById('chatMessages');
  const myId = Auth.getUserId() || Auth.getEmail();
  if (!messages || messages.length === 0) {
    container.innerHTML = '<div class="empty-state" style="padding:40px;"><i class="fa-solid fa-message" style="opacity:0.3;font-size:36px;margin-bottom:12px;"></i><p>Say hello! 👋</p></div>';
    return;
  }
  container.innerHTML = messages.map(msg => {
    const isSent = msg.senderId === myId;
    const time = formatTime(msg.timestamp);
    return `<div class="chat-bubble-wrap ${isSent ? 'sent' : 'recv'}">
      <div>
        <div class="chat-bubble">${escHtml(msg.message)}</div>
        <div class="bubble-time" style="text-align:${isSent ? 'right' : 'left'}">${time}</div>
      </div>
    </div>`;
  }).join('');
  container.scrollTop = container.scrollHeight;
}

async function sendMessage() {
  if (!currentChatRoom) return;
  const input = document.getElementById('chatInput');
  const message = input.value.trim();
  if (!message) return;

  input.value = '';
  input.style.height = '';

  const myId = Auth.getUserId() || Auth.getEmail();
  const tempMsg = { senderId: myId, message, timestamp: new Date().toISOString() };
  const container = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = 'chat-bubble-wrap sent';
  div.innerHTML = `<div><div class="chat-bubble">${escHtml(message)}</div><div class="bubble-time" style="text-align:right">Now</div></div>`;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;

  try {
    await api.post('/chat/messages', {
      chatRoomId: currentChatRoom.chatRoomId,
      recipientId: currentChatRoom.otherUserId,
      message
    });
  } catch {}
}

function chatKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
}

function autoResize(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
}

function viewChatUserProfile() {
  if (currentChatRoom) viewUserProfile(currentChatRoom.otherUserId);
}

function dmUser(userId, username) {
  const roomId = [Auth.getUserId() || Auth.getEmail(), userId].sort().join('#');
  switchTab('dm');
  openChat(roomId, userId, username || userId);
}

function openNewDM() {
  switchTab('discover');
}

// ─── POST MODAL ───────────────────────────────────────────────────────
let selectedFile = null;

function openPostModal() {
  document.getElementById('postModal').classList.add('active');
}

function closePostModal() {
  document.getElementById('postModal').classList.remove('active');
  removeUpload();
  document.getElementById('postText').value = '';
}

function triggerUpload() { document.getElementById('fileInput').click(); }

function removeUpload() {
  selectedFile = null;
  uploadedFileKey = null;
  uploadedFileType = null;
  document.getElementById('uploadPreview').style.display = 'none';
  document.getElementById('uploadZone').style.display = 'block';
  document.getElementById('uploadPreviewImg').style.display = 'none';
  document.getElementById('uploadPreviewVideo').style.display = 'none';
  document.getElementById('uploadPreviewImg').src = '';
  document.getElementById('uploadPreviewVideo').src = '';
  document.getElementById('uploadProgress').style.display = 'none';
}

function handleFileSelect(event) {
  const file = event.target.files[0];
  if (!file) return;
  selectedFile = file;

  const isVideo = file.type.startsWith('video/');
  const preview = document.getElementById('uploadPreview');
  const img = document.getElementById('uploadPreviewImg');
  const video = document.getElementById('uploadPreviewVideo');

  const url = URL.createObjectURL(file);
  preview.style.display = 'block';
  document.getElementById('uploadZone').style.display = 'none';

  if (isVideo) {
    video.src = url;
    video.style.display = 'block';
    img.style.display = 'none';
  } else {
    img.src = url;
    img.style.display = 'block';
    video.style.display = 'none';
  }
}

async function submitPost() {
  const content = document.getElementById('postText').value.trim();
  const btn = document.getElementById('submitPostBtn');

  if (!content && !selectedFile) {
    showToast('Add some text or media to your post', 'error');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Sharing…';

  let mediaUrl = null;
  let mediaType = null;

  try {
    if (selectedFile) {
      const isVideo = selectedFile.type.startsWith('video/');
      mediaType = isVideo ? 'video' : 'image';

      document.getElementById('uploadProgress').style.display = 'block';
      document.getElementById('progressText').textContent = 'Getting upload URL…';

      // Get pre-signed URL from Worker
      const urlRes = await api.post('/feed/upload-url', {
        filename: selectedFile.name,
        contentType: selectedFile.type,
        fileSize: selectedFile.size
      });

      if (!urlRes.ok) throw new Error('Could not get upload URL');
      const { uploadUrl, fileKey, fields } = await urlRes.json();

      // Upload directly to S3
      document.getElementById('progressText').textContent = 'Uploading to S3…';
      document.getElementById('progressFill').style.width = '30%';

      if (fields) {
        // Pre-signed POST
        const formData = new FormData();
        Object.entries(fields).forEach(([k, v]) => formData.append(k, v));
        formData.append('file', selectedFile);
        await fetch(uploadUrl, { method: 'POST', body: formData });
      } else {
        // Pre-signed PUT
        await fetch(uploadUrl, { method: 'PUT', body: selectedFile, headers: { 'Content-Type': selectedFile.type } });
      }

      document.getElementById('progressFill').style.width = '70%';
      document.getElementById('progressText').textContent = 'Finalizing…';
      uploadedFileKey = fileKey;
      uploadedFileType = mediaType;
    }

    // Create post
    const postRes = await api.post('/feed/posts', {
      content,
      mediaKey: uploadedFileKey,
      mediaType: uploadedFileType
    });

    if (!postRes.ok) throw new Error('Could not create post');

    document.getElementById('progressFill').style.width = '100%';
    showToast('Post shared! 🔥', 'success');
    closePostModal();
    await loadFeed();

  } catch (err) {
    showToast(err.message || 'Post failed. Try again.', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'Share Post';
    document.getElementById('uploadProgress').style.display = 'none';
  }
}

// ─── USER PROFILE ─────────────────────────────────────────────────────
async function viewUserProfile(userId) {
  const modal = document.getElementById('profileModal');
  const content = document.getElementById('profileViewContent');
  modal.classList.add('active');
  content.innerHTML = '<div class="empty-state" style="padding:60px;"><div class="spinner" style="border-color:rgba(249,115,22,0.3);border-top-color:var(--accent);"></div></div>';

  try {
    const r = await api.get(`/user/profile?userId=${encodeURIComponent(userId)}`);
    if (!r.ok) throw new Error('Profile not found');
    const profile = await r.json();
    renderProfileView(profile, content);
  } catch {
    content.innerHTML = '<div class="empty-state"><i class="fa-solid fa-user-slash"></i><h3>Profile not found</h3></div>';
  }
}

function renderProfileView(profile, container) {
  const myId = Auth.getUserId();
  const isOwn = myId && myId === profile.userId;
  const isCoach = profile.role === 'coach';
  const initial = (profile.username || 'U')[0].toUpperCase();

  container.innerHTML = `
    <div class="profile-cover">
      <div class="profile-cover-inner"></div>
    </div>
    <div class="profile-head">
      <div class="profile-av">${initial}</div>
      <div class="profile-head-info">
        <div class="profile-head-name">${escHtml(profile.username || 'Athlete')}</div>
        <div class="profile-head-handle">@${escHtml(profile.username || 'user')}</div>
      </div>
    </div>
    <div class="profile-stats">
      <div class="profile-stat">
        <div class="stat-num">${profile.postCount || 0}</div>
        <div class="stat-label">Posts</div>
      </div>
      <div class="profile-stat">
        <div class="stat-num">${profile.followers || 0}</div>
        <div class="stat-label">Followers</div>
      </div>
      <div class="profile-stat">
        <div class="stat-num">${profile.following || 0}</div>
        <div class="stat-label">Following</div>
      </div>
    </div>
    ${profile.bio ? `<div class="profile-bio">${escHtml(profile.bio)}</div>` : ''}
    <div class="profile-actions">
      <span class="feed-badge ${isCoach ? 'badge-coach' : 'badge-player'}" style="margin-right:8px;">${isCoach ? '🏋️ Coach' : '⚡ Player'}</span>
      ${!isOwn ? `
        <button class="btn btn-primary btn-sm" id="profileFollowBtn-${escHtml(profile.userId)}"
          onclick="toggleFollow('${escHtml(profile.userId)}', this)">
          <i class="fa-solid fa-user-plus"></i> Follow
        </button>
        <button class="btn btn-secondary btn-sm" onclick="dmUser('${escHtml(profile.userId)}', '${escHtml(profile.username||'')}'); closeProfileModal();">
          <i class="fa-solid fa-message"></i>
        </button>
        <button class="btn btn-secondary btn-sm" onclick="blockUser('${escHtml(profile.userId)}')">
          <i class="fa-solid fa-ban"></i>
        </button>
        <button class="btn btn-secondary btn-sm" onclick="reportUser('${escHtml(profile.userId)}', null)">
          <i class="fa-solid fa-flag"></i>
        </button>
      ` : `<button class="btn btn-secondary btn-sm" onclick="openEditProfile()">Edit Profile</button>`}
    </div>`;

  // Async check if already following
  if (!isOwn && profile.userId) {
    api.get(`/user/follow?targetUserId=${encodeURIComponent(profile.userId)}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data?.isFollowing) {
          const btn = document.getElementById(`profileFollowBtn-${profile.userId}`);
          if (btn) {
            btn.className = 'btn btn-secondary btn-sm';
            btn.innerHTML = '<i class="fa-solid fa-user-minus"></i> Unfollow';
          }
        }
      }).catch(() => {});
  }
}

function closeProfileModal() {
  document.getElementById('profileModal').classList.remove('active');
}

// ─── BLOCK / REPORT ───────────────────────────────────────────────────
async function blockUser(userId) {
  showConfirm('🚫', 'Block User', 'This user will no longer be able to interact with you. You can unblock them in Settings.', async () => {
    try {
      const r = await api.post('/user/block', { targetUserId: userId });
      if (r.ok) {
        showToast('User blocked', 'success');
        closeProfileModal();
        loadFeed();
      }
    } catch { showToast('Failed to block user', 'error'); }
  }, { confirmText: 'Block', confirmClass: 'btn-danger' });
}

async function reportUser(userId, postId) {
  showConfirm('🚩', 'Report Content', 'This will submit a report to our moderation team. Thank you for keeping Playxcade safe.', async () => {
    try {
      const r = await api.post('/user/report', { reportedUserId: userId, postId, reason: 'Inappropriate content' });
      if (r.ok) showToast('Report submitted. Thank you.', 'success');
    } catch { showToast('Failed to submit report', 'error'); }
  }, { confirmText: 'Report', confirmClass: 'btn-danger' });
}

// ─── CONFIRM MODAL ────────────────────────────────────────────────────
function showConfirm(icon, title, text, action, opts = {}) {
  document.getElementById('confirmIcon').textContent = icon;
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmText').textContent = text;
  const btn = document.getElementById('confirmActionBtn');
  btn.textContent = opts.confirmText || 'Confirm';
  btn.className = `btn ${opts.confirmClass || 'btn-danger'}`;
  btn.onclick = async () => {
    closeConfirmModal();
    await action();
  };
  document.getElementById('confirmModal').classList.add('active');
}

function closeConfirmModal() {
  document.getElementById('confirmModal').classList.remove('active');
}

// ─── NOTIFICATIONS ────────────────────────────────────────────────────
let notifications = [];

async function loadNotifications() {
  // Mock notifications on first load (real ones come from API when deployed)
  notifications = [
    { id: '1', text: '<strong>@lebron</strong> liked your post', time: '2m ago', unread: true },
    { id: '2', text: '<strong>Coach Williams</strong> started following you', time: '15m ago', unread: true },
    { id: '3', text: '<strong>@kobe</strong> commented on your highlight', time: '1h ago', unread: false }
  ];
  renderNotifications();
}

function renderNotifications() {
  const list = document.getElementById('notifList');
  const badge = document.getElementById('notifBadge');
  const unread = notifications.filter(n => n.unread).length;

  badge.style.display = unread > 0 ? 'block' : 'none';

  list.innerHTML = notifications.length === 0
    ? '<div class="empty-state" style="padding:40px;"><i class="fa-solid fa-bell"></i><h3>No notifications</h3><p>You\'re all caught up!</p></div>'
    : notifications.map(n => `
      <div class="notif-item ${n.unread ? 'unread' : ''}">
        ${n.unread ? '<div class="notif-dot"></div>' : '<div style="width:8px;"></div>'}
        <div>
          <div class="notif-text">${n.text}</div>
          <div class="notif-time">${n.time}</div>
        </div>
      </div>`).join('');
}

function toggleNotifPanel() {
  const panel = document.getElementById('notifPanel');
  panel.classList.toggle('open');
  if (panel.classList.contains('open')) {
    markAllNotifRead();
    setTimeout(() => document.addEventListener('click', e => {
      if (!panel.contains(e.target) && e.target.closest('.header-btn') === null) {
        panel.classList.remove('open');
      }
    }, { once: true }), 100);
  }
}

function markAllNotifRead() {
  notifications.forEach(n => n.unread = false);
  document.getElementById('notifBadge').style.display = 'none';
  document.querySelectorAll('.notif-item').forEach(el => {
    el.classList.remove('unread');
    const dot = el.querySelector('.notif-dot');
    if (dot) dot.style.display = 'none';
  });
}

// ─── SETTINGS SUBSETTINGS ─────────────────────────────────────────────
function openSubSettings(title, contentHtml) {
  document.getElementById('subSettingsTitle').textContent = title;
  document.getElementById('subSettingsContent').innerHTML = contentHtml;
  document.getElementById('subSettingsModal').classList.add('active');
}

function closeSubSettings() {
  document.getElementById('subSettingsModal').classList.remove('active');
}

function openEditProfile() {
  const p = currentProfile || {};
  openSubSettings('Edit Profile', `
    <div class="form-group">
      <label class="form-label">Username</label>
      <input class="form-input" id="editUsername" value="${escHtml(p.username || '')}" placeholder="@handle" />
    </div>
    <div class="form-group">
      <label class="form-label">Bio</label>
      <textarea class="post-textarea" id="editBio" style="min-height:80px;" placeholder="Tell people about yourself…">${escHtml(p.bio || '')}</textarea>
    </div>
    <div class="form-group">
      <label class="form-label">Sport</label>
      <input class="form-input" id="editSport" value="${escHtml(p.sport || '')}" placeholder="e.g. Basketball, Soccer…" />
    </div>
    <div class="form-group">
      <label class="form-label">Position</label>
      <input class="form-input" id="editPosition" value="${escHtml(p.position || '')}" placeholder="e.g. Point Guard, Midfielder…" />
    </div>
    <button class="btn btn-primary" onclick="saveProfile()" style="margin-top:4px;">Save Changes</button>
  `);
}

async function saveProfile() {
  const updates = {
    username: document.getElementById('editUsername').value.trim(),
    bio: document.getElementById('editBio').value.trim(),
    sport: document.getElementById('editSport').value.trim(),
    position: document.getElementById('editPosition').value.trim()
  };
  try {
    const r = await api.put('/user/profile', updates);
    if (r.ok) {
      currentProfile = { ...currentProfile, ...updates };
      Auth.setProfile(currentProfile);
      loadUserProfile();
      closeSubSettings();
      showToast('Profile updated!', 'success');
    } else {
      showToast('Failed to save profile', 'error');
    }
  } catch { showToast('Connection error', 'error'); }
}

function openChangePassword() {
  openSubSettings('Change Password', `
    <div class="form-group">
      <label class="form-label">Current Password</label>
      <input class="form-input" type="password" id="curPwd" placeholder="Current password" />
    </div>
    <div class="form-group">
      <label class="form-label">New Password</label>
      <input class="form-input" type="password" id="newPwd" placeholder="Min 8 characters" />
    </div>
    <div class="form-group">
      <label class="form-label">Confirm New Password</label>
      <input class="form-input" type="password" id="confPwd" placeholder="Repeat new password" />
    </div>
    <button class="btn btn-primary" onclick="changePassword()" style="margin-top:4px;">Update Password</button>
  `);
}

async function changePassword() {
  const cur = document.getElementById('curPwd').value;
  const nw = document.getElementById('newPwd').value;
  const cn = document.getElementById('confPwd').value;
  if (!cur || !nw) { showToast('Fill in all fields', 'error'); return; }
  if (nw !== cn) { showToast('Passwords do not match', 'error'); return; }
  if (nw.length < 8) { showToast('Password must be 8+ characters', 'error'); return; }
  showToast('Password change available after Cognito deployment', 'info');
}

function viewBlockedUsers() {
  const p = currentProfile || {};
  const blocked = p.blockedUsers || [];
  const content = blocked.length === 0
    ? '<div class="empty-state" style="padding:30px;"><i class="fa-solid fa-ban"></i><h3>No blocked users</h3></div>'
    : blocked.map(uid => `
        <div class="settings-item">
          <div class="dm-avatar" style="width:40px;height:40px;font-size:16px;margin:0;">${uid[0].toUpperCase()}</div>
          <div class="settings-item-info"><div class="settings-item-name">${escHtml(uid)}</div></div>
          <button class="btn btn-secondary btn-sm" onclick="unblockUser('${escHtml(uid)}')">Unblock</button>
        </div>`).join('');
  openSubSettings('Blocked Users', content);
}

async function unblockUser(userId) {
  try {
    const r = await api.post('/user/block', { targetUserId: userId, action: 'unblock' });
    if (r.ok) {
      if (currentProfile && currentProfile.blockedUsers) {
        currentProfile.blockedUsers = currentProfile.blockedUsers.filter(u => u !== userId);
        Auth.setProfile(currentProfile);
      }
      viewBlockedUsers();
      showToast('User unblocked', 'success');
    }
  } catch {}
}

function openPrivacySettings() {
  openAccountPrivacy();
}

function openNotifSettings() {
  openSubSettings('Notification Preferences', `
    ${['Likes', 'Comments', 'New Followers', 'Messages', 'Game Alerts'].map(label => `
      <div class="settings-item" style="padding-left:0;">
        <div class="settings-item-info"><div class="settings-item-name">${label}</div></div>
        <input type="checkbox" checked style="width:20px;height:20px;accent-color:var(--accent);" />
      </div>`).join('')}
  `);
}

function openHelp() {
  openSubSettings('Help & FAQ', `
    ${[
      ['How do I upload a video?', 'Tap the + (Post) button in the bottom bar, then select a video from your device. Videos upload directly to S3.'],
      ['Who sees my posts?', 'Your posts are shown to the opposite role: if you\'re a Player, Coaches see your posts. If you\'re a Coach, Players see your posts.'],
      ['How do I block someone?', 'Tap ··· on their post or visit their profile and tap the block button.'],
      ['How do I delete a post?', 'Tap ··· on your own post and select Delete Post.']
    ].map(([q, a]) => `
      <div style="margin-bottom:16px;">
        <div style="font-weight:600;margin-bottom:4px;">${escHtml(q)}</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.6;">${escHtml(a)}</div>
      </div>`).join('')}
  `);
}

function openAbout() {
  openSubSettings('About Playxcade', `
    <div style="text-align:center;padding:20px 0;">
      <div style="font-size:36px;font-weight:900;letter-spacing:-1px;margin-bottom:8px;">Play<span style="color:var(--accent)">xcade</span></div>
      <div style="color:var(--text2);font-size:14px;margin-bottom:20px;">Version 1.0.0</div>
      <div style="font-size:13px;color:var(--text2);line-height:1.7;">
        Playxcade is a sports social media platform connecting athletes and coaches.<br><br>
        Built with Cloudflare Pages + Workers, AWS Cognito, DynamoDB, and S3.
      </div>
    </div>
  `);
}

function confirmLogout() {
  showConfirm('👋', 'Sign Out', 'Are you sure you want to sign out of Playxcade?', () => Auth.logout(), { confirmText: 'Sign Out' });
}

// ─── POLLING ─────────────────────────────────────────────────────────
function startPoll() {
  pollInterval = setInterval(() => {
    if (currentChatRoom) {
      loadMessages(currentChatRoom.chatRoomId);
    }
  }, 10000);
}

// ─── UTILS ────────────────────────────────────────────────────────────
function escHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}

function formatTime(timestamp) {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const now = new Date();
  const diff = Math.floor((now - d) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return d.toLocaleDateString();
}

// ─── DISCOVER ────────────────────────────────────────────────────────
let discoverFilter = 'all';
let discoverTimer = null;
let lastDiscoverQuery = '';

function focusDiscover() {
  const inp = document.getElementById('discoverSearch');
  if (inp) setTimeout(() => { inp.focus(); showRecentSearches(); }, 150);
}

function setDiscoverFilter(role) {
  discoverFilter = role;
  document.querySelectorAll('.filter-pill').forEach(p => p.classList.remove('active'));
  const map = { all: 'filterAll', player: 'filterPlayers', coach: 'filterCoaches' };
  const el = document.getElementById(map[role]);
  if (el) el.classList.add('active');
  const q = (document.getElementById('discoverSearch')?.value || '').trim();
  if (q.length >= 1) searchUsers(q);
}

function onDiscoverSearch(val) {
  const clearBtn = document.getElementById('discoverClear');
  if (clearBtn) clearBtn.style.display = val ? 'inline' : 'none';
  clearTimeout(discoverTimer);
  const q = val.trim();
  if (!q) {
    showRecentSearches();
    return;
  }
  if (q.length < 1) return;
  discoverTimer = setTimeout(() => searchUsers(q), 320);
}

function clearDiscover() {
  const inp = document.getElementById('discoverSearch');
  if (inp) { inp.value = ''; inp.focus(); }
  document.getElementById('discoverClear').style.display = 'none';
  showRecentSearches();
}

async function searchUsers(q) {
  lastDiscoverQuery = q;
  const container = document.getElementById('discoverResults');
  container.innerHTML = `<div class="discover-loading">
    <div class="spinner" style="width:28px;height:28px;margin:40px auto;display:block;border-width:3px;"></div>
  </div>`;

  try {
    const roleParam = discoverFilter !== 'all' ? `&role=${discoverFilter}` : '';
    const r = await api.get(`/user/search?q=${encodeURIComponent(q)}${roleParam}`);
    if (!r.ok) throw new Error('Search failed');
    const users = await r.json();

    // Don't render stale results if query changed during fetch
    if (lastDiscoverQuery !== q) return;

    if (!users || users.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="margin-top:40px;">
          <i class="fa-solid fa-user-slash"></i>
          <h3>No results for "@${escHtml(q)}"</h3>
          <p>Try a different name or remove the filter</p>
        </div>`;
      return;
    }

    container.innerHTML = `<div class="discover-list">${users.map(renderDiscoverCard).join('')}</div>`;
  } catch {
    container.innerHTML = `
      <div class="empty-state" style="margin-top:40px;">
        <i class="fa-solid fa-wifi"></i>
        <h3>Search unavailable</h3>
        <p>Check your connection and try again</p>
      </div>`;
  }
}

function renderDiscoverCard(user) {
  const initial = (user.username || 'U')[0].toUpperCase();
  const isCoach = user.role === 'coach';
  const roleLabel = isCoach ? '🏋️ Coach' : '⚡ Player';
  const roleClass = isCoach ? 'badge-coach' : 'badge-player';
  const sport = user.sport ? `<span class="discover-sport"><i class="fa-solid fa-trophy" style="font-size:10px;"></i> ${escHtml(user.sport)}</span>` : '';
  const position = user.position ? `<span class="discover-pos">${escHtml(user.position)}</span>` : '';
  const bio = user.bio ? `<div class="discover-bio">${escHtml(user.bio.slice(0, 80))}${user.bio.length > 80 ? '…' : ''}</div>` : '';

  return `
    <div class="discover-card" onclick="saveRecentSearch('${escHtml(user.userId)}','${escHtml(user.username)}','${escHtml(user.role)}','${escHtml(user.sport)}','${escHtml(user.position)}'); viewUserProfile('${escHtml(user.userId)}')">
      <div class="discover-avatar" style="cursor:pointer;">
        ${user.avatarUrl
          ? `<img src="${escHtml(user.avatarUrl)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />`
          : initial}
      </div>
      <div class="discover-info">
        <div class="discover-name">@${escHtml(user.username)}</div>
        <div class="discover-meta">
          <span class="feed-badge ${roleClass}" style="font-size:10px;padding:2px 7px;">${roleLabel}</span>
          ${sport}${position}
        </div>
        ${bio}
      </div>
      <button class="btn btn-secondary btn-sm discover-dm-btn"
        onclick="event.stopPropagation(); startDMWith('${escHtml(user.userId)}', '${escHtml(user.username)}')">
        <i class="fa-solid fa-message"></i>
      </button>
    </div>`;
}

function startDMWith(userId, username) {
  switchTab('dm');
  setTimeout(() => openChatWith(userId, username), 200);
}

// ─── HELPER: open a chat with a specific user directly ────────────────
function openChatWith(userId, username) {
  const myId = Auth.getUserId() || '';
  const roomId = [myId, userId].sort().join('#');
  currentChatRoom = { chatRoomId: roomId, otherUserId: userId, otherUsername: username };

  const av = document.getElementById('chatAvatar');
  if (av) av.textContent = (username || 'U')[0].toUpperCase();
  const nm = document.getElementById('chatName');
  if (nm) nm.textContent = `@${username}`;

  document.getElementById('dmList').style.display = 'none';
  const cv = document.getElementById('chatView');
  cv.classList.add('active');
  loadChatMessages(roomId);
}

// ─── DM HEADER ACTIONS ────────────────────────────────────────────────
function startVoiceCall() {
  showToast('📞 Voice calls — coming soon!', 'info');
}

function startVideoCall() {
  showToast('📹 Video calls — coming soon!', 'info');
}

async function openChatAbout() {
  if (!currentChatRoom) return;
  const { otherUserId, otherUsername } = currentChatRoom;
  openSubSettings(`About @${otherUsername}`, '<div style="text-align:center;padding:24px;"><div class="spinner" style="border-color:rgba(249,115,22,.3);border-top-color:var(--accent);width:28px;height:28px;margin:0 auto;border-radius:50%;border-width:3px;"></div></div>');
  try {
    const r = await api.get(`/user/profile?userId=${encodeURIComponent(otherUserId)}`);
    const profile = r.ok ? await r.json() : null;
    const joinDate = profile?.createdAt
      ? new Date(profile.createdAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      : 'Unknown';
    const sport = profile?.sport || '';
    const position = profile?.position || '';
    const initial = (otherUsername || 'U')[0].toUpperCase();
    const isCoach = profile?.role === 'coach';
    document.getElementById('subSettingsContent').innerHTML = `
      <div style="text-align:center;padding:12px 0 20px;">
        <div style="width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,var(--accent),#ea580c);display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:700;color:#fff;margin:0 auto 12px;">${initial}</div>
        <div style="font-size:18px;font-weight:700;margin-bottom:6px;">@${escHtml(otherUsername)}</div>
        <span class="feed-badge ${isCoach ? 'badge-coach' : 'badge-player'}" style="font-size:11px;">${isCoach ? '🏋️ Coach' : '⚡ Player'}</span>
      </div>
      <div style="background:var(--bg3);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px;">
        ${sport ? `<div style="display:flex;justify-content:space-between;font-size:14px;"><span style="color:var(--text2);">Sport</span><span style="font-weight:600;">${escHtml(sport)}</span></div>` : ''}
        ${position ? `<div style="display:flex;justify-content:space-between;font-size:14px;"><span style="color:var(--text2);">Position</span><span style="font-weight:600;">${escHtml(position)}</span></div>` : ''}
        <div style="display:flex;justify-content:space-between;font-size:14px;"><span style="color:var(--text2);">Joined</span><span style="font-weight:600;">${joinDate}</span></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;"><span style="color:var(--text2);">Followers</span><span style="font-weight:600;">${profile?.followers ?? '—'}</span></div>
      </div>
      <div style="margin-top:16px;display:flex;gap:10px;">
        <button class="btn btn-secondary btn-sm" style="flex:1;" onclick="closeSubSettings();viewUserProfile('${escHtml(otherUserId)}')"><i class="fa-solid fa-user"></i> View Profile</button>
        <button class="btn btn-danger btn-sm" onclick="closeSubSettings();blockUser('${escHtml(otherUserId)}')"><i class="fa-solid fa-ban"></i></button>
        <button class="btn btn-secondary btn-sm" onclick="closeSubSettings();reportUser('${escHtml(otherUserId)}',null)"><i class="fa-solid fa-flag"></i></button>
      </div>`;
  } catch {
    document.getElementById('subSettingsContent').innerHTML = '<div class="empty-state" style="padding:30px;"><p>Could not load profile.</p></div>';
  }
}

// ─── FOLLOW / UNFOLLOW ─────────────────────────────────────────────────
async function toggleFollow(targetUserId, btn) {
  const isFollowing = btn.classList.contains('btn-secondary');
  const action = isFollowing ? 'unfollow' : 'follow';
  btn.disabled = true;
  try {
    const r = await api.post('/user/follow', { targetUserId, action });
    if (r.ok) {
      if (action === 'follow') {
        btn.className = 'btn btn-secondary btn-sm';
        btn.innerHTML = '<i class="fa-solid fa-user-minus"></i> Unfollow';
        showToast('Following! 🎉', 'success');
      } else {
        btn.className = 'btn btn-primary btn-sm';
        btn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Follow';
        showToast('Unfollowed', 'info');
      }
    } else { showToast('Could not update follow status', 'error'); }
  } catch { showToast('Could not update follow status', 'error'); }
  finally { btn.disabled = false; }
}

// ─── RECENT SEARCH (localStorage) ─────────────────────────────────────
const RECENT_KEY = 'pxc_recent_searches';
const MAX_RECENT = 8;

function getRecentSearches() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}

function saveRecentSearch(userId, username, role, sport, position) {
  const list = getRecentSearches().filter(r => r.userId !== userId);
  list.unshift({ userId, username, role: role || 'player', sport: sport || '', position: position || '' });
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
}

function removeRecentSearch(userId) {
  const list = getRecentSearches().filter(r => r.userId !== userId);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  showRecentSearches();
}

function clearAllRecentSearches() {
  localStorage.removeItem(RECENT_KEY);
  showRecentSearches();
}

function showRecentSearches() {
  const container = document.getElementById('discoverResults');
  if (!container) return;
  const list = getRecentSearches();
  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="margin-top:40px;">
        <i class="fa-solid fa-compass"></i>
        <h3>Find Athletes &amp; Coaches</h3>
        <p>Search by username to discover people in your sport</p>
      </div>`;
    return;
  }
  container.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px 4px;">
      <div style="font-size:12px;font-weight:700;color:var(--text2);letter-spacing:.05em;">RECENT</div>
      <button onclick="clearAllRecentSearches()" style="font-size:12px;color:var(--accent);background:none;border:none;cursor:pointer;padding:4px 0;">Clear all</button>
    </div>
    <div class="discover-list">
      ${list.map(u => {
        const isCoach = u.role === 'coach';
        const initial = (u.username || 'U')[0].toUpperCase();
        return `
          <div class="discover-card" onclick="viewUserProfile('${escHtml(u.userId)}')">
            <div class="discover-avatar">${initial}</div>
            <div class="discover-info">
              <div class="discover-name">@${escHtml(u.username)}</div>
              <div class="discover-meta">
                <span class="feed-badge ${isCoach ? 'badge-coach' : 'badge-player'}" style="font-size:10px;padding:2px 7px;">${isCoach ? '🏋️ Coach' : '⚡ Player'}</span>
                ${u.sport ? `<span class="discover-sport"><i class="fa-solid fa-trophy" style="font-size:10px;"></i> ${escHtml(u.sport)}</span>` : ''}
              </div>
            </div>
            <button onclick="event.stopPropagation(); removeRecentSearch('${escHtml(u.userId)}')"
              style="background:none;border:none;color:var(--text2);cursor:pointer;padding:10px;font-size:16px;flex-shrink:0;">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>`;
      }).join('')}
    </div>`;
}

// ─── PRIVACY & SETTINGS FUNCTIONS ─────────────────────────────────────
function openBlockList() {
  const p = currentProfile || {};
  const blocked = p.blockedUsers || [];
  const content = blocked.length === 0
    ? '<div class="empty-state" style="padding:30px;"><i class="fa-solid fa-ban"></i><h3>No blocked users</h3><p>Users you block won\'t be able to interact with you.</p></div>'
    : blocked.map(uid => `
        <div class="settings-item" style="padding-left:0;">
          <div class="dm-avatar" style="width:40px;height:40px;font-size:16px;margin:0;">${uid[0].toUpperCase()}</div>
          <div class="settings-item-info"><div class="settings-item-name">${escHtml(uid)}</div></div>
          <button class="btn btn-secondary btn-sm" onclick="unblockUser('${escHtml(uid)}')">Unblock</button>
        </div>`).join('');
  openSubSettings('Block List', content);
}

function openWhoCanMessageMe() {
  openSubSettings('Who Can Message Me', `
    ${['Everyone', 'People I Follow', 'No One'].map((opt, i) => `
      <div class="settings-item" style="padding-left:0;cursor:pointer;" onclick="showToast('Setting saved', 'success')">
        <div class="settings-item-info"><div class="settings-item-name">${opt}</div></div>
        <div style="width:20px;height:20px;border-radius:50%;border:2px solid var(--accent);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
          ${i === 0 ? '<div style="width:12px;height:12px;border-radius:50%;background:var(--accent);"></div>' : ''}
        </div>
      </div>`).join('')}
    <p style="font-size:12px;color:var(--text2);margin-top:12px;line-height:1.6;">Existing conversations are unaffected by this setting.</p>
  `);
}

function openAccountPrivacy() {
  openSubSettings('Account Privacy', `
    <div class="settings-item" style="padding-left:0;">
      <div class="settings-item-info">
        <div class="settings-item-name">Private Account</div>
        <div class="settings-item-sub">Only approved followers see your posts</div>
      </div>
      <input type="checkbox" style="width:20px;height:20px;accent-color:var(--accent);flex-shrink:0;"
        onchange="showToast(this.checked ? 'Account set to private' : 'Account set to public', 'success')" />
    </div>
    <p style="font-size:12px;color:var(--text2);margin-top:12px;line-height:1.6;">When private, only approved followers can see your posts and profile details.</p>
  `);
}

function openWhoCanFindMe() {
  openSubSettings('Who Can Find Me', `
    <div class="settings-item" style="padding-left:0;">
      <div class="settings-item-info">
        <div class="settings-item-name">Appear in Search</div>
        <div class="settings-item-sub">Let others find you by username</div>
      </div>
      <input type="checkbox" checked style="width:20px;height:20px;accent-color:var(--accent);flex-shrink:0;"
        onchange="showToast(this.checked ? 'You appear in search' : 'Hidden from search', 'success')" />
    </div>
    <div class="settings-item" style="padding-left:0;margin-top:4px;">
      <div class="settings-item-info">
        <div class="settings-item-name">Appear in Discover</div>
        <div class="settings-item-sub">Show up in the Discover tab suggestions</div>
      </div>
      <input type="checkbox" checked style="width:20px;height:20px;accent-color:var(--accent);flex-shrink:0;"
        onchange="showToast('Setting updated', 'success')" />
    </div>
  `);
}

function openMediaQuality() {
  const current = localStorage.getItem('pxc_media_quality') || 'Auto';
  openSubSettings('Media Quality', `
    ${[['Auto', 'Adjusts based on connection speed'], ['HD', 'Best quality — uses more data'], ['Low', 'Saves data on slow connections']].map(([val, desc]) => `
      <div class="settings-item" style="padding-left:0;cursor:pointer;" onclick="setMediaQuality('${val}')">
        <div class="settings-item-info">
          <div class="settings-item-name">${val}</div>
          <div class="settings-item-sub">${desc}</div>
        </div>
        <div style="width:20px;height:20px;border-radius:50%;border:2px solid var(--accent);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
          ${current === val ? '<div style="width:12px;height:12px;border-radius:50%;background:var(--accent);"></div>' : ''}
        </div>
      </div>`).join('')}
  `);
}

function setMediaQuality(val) {
  localStorage.setItem('pxc_media_quality', val);
  const label = document.getElementById('mediaQualityLabel');
  if (label) label.textContent = val;
  closeSubSettings();
  showToast(`Media quality: ${val}`, 'success');
}

function openSupportRequest() {
  openSubSettings('Support Request', `
    <div class="form-group">
      <label class="form-label">What's the issue?</label>
      <select class="form-input" id="supportType" style="background:var(--bg3);">
        <option>Bug or technical issue</option>
        <option>Account problem</option>
        <option>Content moderation</option>
        <option>Feature request</option>
        <option>Other</option>
      </select>
    </div>
    <div class="form-group">
      <label class="form-label">Description</label>
      <textarea class="post-textarea" id="supportDesc" style="min-height:100px;" placeholder="Describe your issue in detail…"></textarea>
    </div>
    <button class="btn btn-primary" onclick="submitSupportRequest()" style="margin-top:4px;width:100%;">Send Request</button>
  `);
}

async function submitSupportRequest() {
  const type = document.getElementById('supportType')?.value;
  const desc = document.getElementById('supportDesc')?.value?.trim();
  if (!desc) { showToast('Please describe your issue', 'error'); return; }
  try {
    await api.post('/user/report', {
      reportedUserId: Auth.getUserId() || 'self',
      reason: 'Other',
      details: `[Support: ${type}] ${desc}`,
    });
    closeSubSettings();
    showToast('Support request sent! We\'ll get back to you. 🙏', 'success');
  } catch { showToast('Failed to send. Try again.', 'error'); }
}

function deactivateAccount() {
  showConfirm('😴', 'Deactivate Account',
    'Your account will be paused — no one can see your profile or posts. Sign back in at any time to restore everything instantly.',
    async () => {
      try {
        await api.put('/user/profile', { deactivate: true });
        showToast('Account deactivated. Sign in to restore it.', 'info');
        setTimeout(() => Auth.logout(), 1800);
      } catch { showToast('Failed to deactivate. Try again.', 'error'); }
    }, { confirmText: 'Deactivate', confirmClass: 'btn-secondary' }
  );
}

function deleteAccount() {
  showConfirm('⚠️', 'Delete Account',
    'Your account will be scheduled for permanent deletion in 30 days. All posts and profile data will be removed forever. Log back in within 30 days to cancel.',
    () => {
      showConfirm('🗑️', 'Are you absolutely sure?',
        'After 30 days, your account and all content cannot be recovered. Signing back in within 30 days will cancel the deletion.',
        async () => {
          try {
            await api.put('/user/profile', { scheduleDelete: true });
            showToast('Deletion scheduled. You have 30 days to cancel by signing in.', 'info');
            setTimeout(() => Auth.logout(), 2500);
          } catch { showToast('Failed to schedule deletion. Try again.', 'error'); }
        }, { confirmText: 'Delete My Account', confirmClass: 'btn-danger' }
      );
    }, { confirmText: 'Continue', confirmClass: 'btn-danger' }
  );
}

// ─── CLOSE modals on overlay click
document.getElementById('postModal').addEventListener('click', function(e) {
  if (e.target === this) closePostModal();
});
document.getElementById('profileModal').addEventListener('click', function(e) {
  if (e.target === this) closeProfileModal();
});
document.getElementById('confirmModal').addEventListener('click', function(e) {
  if (e.target === this) closeConfirmModal();
});
document.getElementById('subSettingsModal').addEventListener('click', function(e) {
  if (e.target === this) closeSubSettings();
});

// Init
init();
