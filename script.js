// ═══════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════
const COLORS = ['#8B5CF6', '#3B82F6', '#EC4899', '#10B981', '#F59E0B', '#EF4444', '#06B6D4', '#6366F1', '#A855F7', '#84CC16'];
const PLAYLISTS = [
    { name: 'Liked Songs', meta: 'Playlist • 124 songs', col: '#4B0082', icon: 'fa-heart' },
    { name: 'Your Episodes', meta: 'Podcast episodes', col: '#006450', icon: 'fa-bookmark' },
    { name: 'Chill Vibes', meta: 'Playlist • You', col: '#E91429', icon: null },
    { name: 'Late Night Drive', meta: 'Playlist • You', col: '#148A08', icon: null },
    { name: 'Workout Hits', meta: 'Playlist • You', col: '#E8A600', icon: null },
    { name: 'Focus Mode', meta: 'Playlist • You', col: '#8D67AB', icon: null },
];

// ═══════════════════════════════════════
// STATE
// ═══════════════════════════════════════
let currentTrack = null, isPlaying = false;
let isShuffle = false, isRepeat = false, isLiked = false;
let queue = [], qIdx = 0;
let searchTimeout = null;
let progressTimer = null;
// Fake progress state (for UI feel without real YT API)
let fakeStart = 0, fakeDur = 210, fakeOffset = 0, fakeRunning = false;

// ═══════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════
const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const fmt = s => { if (!s || isNaN(s)) return '0:00'; const m = Math.floor(s / 60), sec = Math.floor(s % 60); return `${m}:${sec.toString().padStart(2, '0')}`; };
const svgPH = (lbl, col, round = false) => `data:image/svg+xml,${encodeURIComponent(`<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" rx="${round ? 50 : 8}" fill="${col}"/><text x="50" y="62" text-anchor="middle" font-size="42" font-family="Arial" fill="white">${lbl ? lbl[0].toUpperCase() : '♪'}</text></svg>`)}`;

function showToast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 2800); }

// ═══════════════════════════════════════
// ITUNES API
// ═══════════════════════════════════════
async function iTunes(term, limit = 20) {
    try {
        const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=${limit}&media=music`);
        const d = await r.json(); return d.results || [];
    } catch (e) { return []; }
}

function fromItunes(t, i) {
    return {
        name: t.trackName || 'Unknown',
        artist: t.artistName || '',
        art: t.artworkUrl100?.replace('100x100bb', '600x600bb') || svgPH(t.trackName || '?', COLORS[i % COLORS.length]),
        ytQuery: `${t.trackName} ${t.artistName} official audio`
    };
}

// ═══════════════════════════════════════
// YOUTUBE SEARCH — multiple fallback APIs
// ═══════════════════════════════════════
const YT_SEARCH_APIS = [
    q => `https://inv.nadeko.net/api/v1/search?q=${encodeURIComponent(q)}&type=video&fields=videoId,title,author,videoThumbnails&page=1`,
    q => `https://invidious.fdn.fr/api/v1/search?q=${encodeURIComponent(q)}&type=video&fields=videoId,title,author,videoThumbnails&page=1`,
    q => `https://iv.melmac.space/api/v1/search?q=${encodeURIComponent(q)}&type=video&fields=videoId,title,author,videoThumbnails&page=1`,
    q => `https://invidious.privacyredirect.com/api/v1/search?q=${encodeURIComponent(q)}&type=video&fields=videoId,title,author,videoThumbnails&page=1`,
    q => `https://yt.cdaut.de/api/v1/search?q=${encodeURIComponent(q)}&type=video&fields=videoId,title,author,videoThumbnails&page=1`,
];

async function ytSearch(query) {
    for (const api of YT_SEARCH_APIS) {
        try {
            const r = await fetch(api(query), { signal: AbortSignal.timeout(4000) });
            if (r.ok) { const d = await r.json(); if (Array.isArray(d) && d.length) return d; }
        } catch (e) { }
    }
    return null;
}

function getThumb(v) {
    const ts = v.videoThumbnails || [];
    for (const q of ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault']) {
        const t = ts.find(x => x.quality === q); if (t) return t.url;
    }
    return `https://img.youtube.com/vi/${v.videoId}/hqdefault.jpg`;
}

// ═══════════════════════════════════════
// OPEN YOUTUBE IN MODAL
// ═══════════════════════════════════════
function openYTModal(videoId, track) {
    const modal = document.getElementById('yt-modal');
    const iframe = document.getElementById('yt-iframe');
    document.getElementById('yt-modal-title').textContent = track.name || '';
    document.getElementById('yt-modal-artist').textContent = track.artist || '';
    // autoplay=1, so it starts immediately
    iframe.src = `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`;
    modal.classList.add('on');
    isPlaying = true; updatePlayBtn();
    startFakeProgress(track.fakeDur || 210);
}

function closeYTModal() {
    const modal = document.getElementById('yt-modal');
    const iframe = document.getElementById('yt-iframe');
    iframe.src = '';
    modal.classList.remove('on');
    isPlaying = false; updatePlayBtn();
    stopFakeProgress();
}

document.getElementById('yt-close').addEventListener('click', closeYTModal);
document.getElementById('yt-modal').addEventListener('click', e => { if (e.target === document.getElementById('yt-modal')) closeYTModal(); });

// ═══════════════════════════════════════
// FAKE PROGRESS (visual only)
// ═══════════════════════════════════════
function startFakeProgress(dur) {
    fakeDur = dur || 210; fakeOffset = 0; fakeStart = Date.now(); fakeRunning = true;
    document.getElementById('tt').textContent = fmt(fakeDur);
    clearInterval(progressTimer);
    progressTimer = setInterval(() => {
        if (!fakeRunning) return;
        const elapsed = (Date.now() - fakeStart) / 1000 + fakeOffset;
        if (elapsed >= fakeDur) { stopFakeProgress(); onSongEnd(); return; }
        const pct = (elapsed / fakeDur) * 100;
        document.getElementById('pfill').style.width = pct + '%';
        document.getElementById('tc').textContent = fmt(elapsed);
    }, 500);
}
function stopFakeProgress() { fakeRunning = false; clearInterval(progressTimer); }
function onSongEnd() {
    if (isRepeat) { openYTModal(currentTrack._videoId, currentTrack); return; }
    if (queue.length) {
        qIdx = isShuffle ? Math.floor(Math.random() * queue.length) : (qIdx + 1) % queue.length;
        playTrack(queue[qIdx]);
    } else { isPlaying = false; updatePlayBtn(); }
}

// Seek via progress bar
document.getElementById('pbar').addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    const pct = (e.clientX - r.left) / r.width;
    fakeOffset = pct * fakeDur; fakeStart = Date.now();
    document.getElementById('pfill').style.width = (pct * 100) + '%';
    document.getElementById('tc').textContent = fmt(pct * fakeDur);
    // Also seek in iframe if possible via postMessage
    try {
        document.getElementById('yt-iframe').contentWindow.postMessage(
            JSON.stringify({ event: 'command', func: 'seekTo', args: [pct * fakeDur, true] }), '*');
    } catch (e) { }
});

// ═══════════════════════════════════════
// PLAYER CONTROLS
// ═══════════════════════════════════════
function updatePlayBtn() {
    document.getElementById('playbtn').innerHTML = isPlaying ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
}
function updateLikeBtn() {
    const b = document.getElementById('plike');
    b.className = 'plike' + (isLiked ? ' on' : '');
    b.innerHTML = isLiked ? '<i class="fa-solid fa-heart"></i>' : '<i class="fa-regular fa-heart"></i>';
}

document.getElementById('playbtn').addEventListener('click', () => {
    if (!currentTrack) return;
    if (isPlaying) {
        closeYTModal();
    } else {
        if (currentTrack._videoId) openYTModal(currentTrack._videoId, currentTrack);
        else playTrack(currentTrack);
    }
});
document.getElementById('prev').addEventListener('click', () => {
    if (!queue.length) return;
    qIdx = (qIdx - 1 + queue.length) % queue.length; playTrack(queue[qIdx]);
});
document.getElementById('nxt').addEventListener('click', () => {
    if (!queue.length) return;
    qIdx = isShuffle ? Math.floor(Math.random() * queue.length) : (qIdx + 1) % queue.length;
    playTrack(queue[qIdx]);
});
document.getElementById('shuf').addEventListener('click', () => {
    isShuffle = !isShuffle; document.getElementById('shuf').classList.toggle('on', isShuffle);
});
document.getElementById('rep').addEventListener('click', () => {
    isRepeat = !isRepeat; document.getElementById('rep').classList.toggle('on', isRepeat);
});
document.getElementById('plike').addEventListener('click', () => {
    if (!currentTrack) return; isLiked = !isLiked; updateLikeBtn();
    showToast(isLiked ? 'Added to Liked Songs ♥' : 'Removed from Liked Songs');
});
document.getElementById('vbtn').addEventListener('click', () => {
    showToast('Volume controlled inside the YouTube player');
});

// ═══════════════════════════════════════
// PLAY TRACK
// ═══════════════════════════════════════
async function playTrack(track) {
    currentTrack = track;
    // Show player bar
    document.getElementById('pempty').style.display = 'none';
    document.getElementById('pt').style.display = 'flex';
    document.getElementById('pcenter').style.display = 'flex';
    document.getElementById('pr').style.display = 'flex';
    document.getElementById('part').src = track.art || svgPH(track.name, '#444');
    document.getElementById('pn').textContent = track.name || '—';
    document.getElementById('pa').textContent = track.artist || '—';
    isLiked = false; updateLikeBtn();
    isPlaying = false; updatePlayBtn();

    // Stop previous
    closeYTModal();
    stopFakeProgress();
    document.getElementById('pfill').style.width = '0%';
    document.getElementById('tc').textContent = '0:00';
    document.getElementById('tt').textContent = '0:00';

    showToast(`🔍 Finding "${track.name}"…`);

    // If we already have videoId
    if (track._videoId) { openYTModal(track._videoId, track); return; }

    // Search YouTube
    const query = track.ytQuery || `${track.name} ${track.artist} official audio`;
    const results = await ytSearch(query);

    if (results && results.length) {
        const vid = results[0];
        track._videoId = vid.videoId;
        openYTModal(vid.videoId, track);
    } else {
        // Fallback: open YouTube search in new tab
        showToast('Opening YouTube search…');
        const ytURL = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
        window.open(ytURL, '_blank');
        isPlaying = false; updatePlayBtn();
    }
}

// ═══════════════════════════════════════
// SIDEBAR
// ═══════════════════════════════════════
document.getElementById('plist').innerHTML = PLAYLISTS.map(p => `
  <div class="pitem">
    <div class="pthumb" style="background:${p.col}">
      ${p.icon ? `<i class="fa-solid ${p.icon}" style="color:#fff;font-size:18px"></i>` : `<span style="color:#fff;font-size:18px;font-weight:700">${p.name[0]}</span>`}
    </div>
    <div><div class="pname">${p.name}</div><div class="pmeta">${p.meta}</div></div>
  </div>`).join('');
document.querySelectorAll('.pill').forEach(p => p.addEventListener('click', () => {
    document.querySelectorAll('.pill').forEach(x => x.classList.remove('active')); p.classList.add('active');
}));

// ═══════════════════════════════════════
// HOME — build cards
// ═══════════════════════════════════════
function makeCard(t, i, round = false) {
    const ph = svgPH(t.name, COLORS[i % COLORS.length], round);
    return `<div class="card" data-i="${i}">
    <img class="cimg${round ? ' round' : ''}" src="${t.art}" loading="lazy" onerror="this.src='${ph}'">
    <button class="cplay"><i class="fa-solid fa-play"></i></button>
    <div class="cname">${t.name}</div>
    <div class="cdesc">${t.artist}</div>
  </div>`;
}
function attachCards(el, tracks) {
    el.querySelectorAll('.card').forEach((c, i) => {
        const fn = () => { queue = tracks; qIdx = i; playTrack(tracks[i]); };
        c.addEventListener('click', fn);
        c.querySelector('.cplay').addEventListener('click', e => { e.stopPropagation(); fn(); });
    });
}

async function loadHome() {
    document.getElementById('greet').textContent = greet();
    // Quick picks
    const qr = await iTunes('top hits 2024', 6);
    const qt = qr.map(fromItunes);
    document.getElementById('qgrid').innerHTML = qt.map((t, i) => `
    <div class="qcard" data-i="${i}">
      <img class="qimg" src="${t.art}" loading="lazy" onerror="this.src='${svgPH(t.name, COLORS[i % COLORS.length])}'">
      <span class="qlabel">${t.name}</span>
      <button class="qplay"><i class="fa-solid fa-play"></i></button>
    </div>`).join('');
    document.getElementById('qgrid').querySelectorAll('.qcard').forEach((c, i) => {
        const fn = () => { queue = qt; qIdx = i; playTrack(qt[i]); };
        c.addEventListener('click', fn); c.querySelector('.qplay').addEventListener('click', e => { e.stopPropagation(); fn(); });
    });

    // Made for you
    const mfyr = await iTunes('pop chill 2024', 8);
    const mfyt = mfyr.map(fromItunes);
    const mfyEl = document.getElementById('mfy');
    mfyEl.innerHTML = mfyt.map((t, i) => makeCard(t, i)).join('');
    attachCards(mfyEl, mfyt);

    // Trending
    const tr = await iTunes('hip hop trending 2024', 8);
    const tt = tr.map(fromItunes);
    const tEl = document.getElementById('trending');
    tEl.innerHTML = tt.map((t, i) => makeCard(t, i)).join('');
    attachCards(tEl, tt);

    // Artists
    const ar = await iTunes('popular artist 2024', 20);
    const seen = new Set();
    const at = ar.filter(t => { if (!t.artistName || seen.has(t.artistName)) return false; seen.add(t.artistName); return true; })
        .slice(0, 8).map((t, i) => ({ name: t.artistName, artist: 'Artist', art: t.artworkUrl100?.replace('100x100bb', '600x600bb') || svgPH(t.artistName, COLORS[i % COLORS.length], true), ytQuery: `${t.artistName} greatest hits` }));
    const aEl = document.getElementById('artists');
    aEl.innerHTML = at.map((t, i) => makeCard(t, i, true)).join('');
    attachCards(aEl, at);
}

// ═══════════════════════════════════════
// SEARCH
// ═══════════════════════════════════════
const qEl = document.getElementById('q'), xEl = document.getElementById('xbtn');
function showHome() { document.getElementById('home').style.display = ''; document.getElementById('sr-sec').classList.remove('on'); }
function showSR() { document.getElementById('home').style.display = 'none'; document.getElementById('sr-sec').classList.add('on'); }

async function doSearch(query) {
    if (!query.trim()) { showHome(); return; }
    showSR();
    document.getElementById('sr-title').textContent = `Results for "${query}"`;
    const body = document.getElementById('sr-body');
    body.innerHTML = '<div class="spin-wrap"><div class="spinner"></div></div>';

    // Search YouTube directly
    const results = await ytSearch(`${query} official audio`);

    if (!results || !results.length) {
        // Fallback to iTunes
        const ir = await iTunes(query, 20);
        if (!ir.length) { body.innerHTML = `<div class="no-res"><i class="fa-solid fa-magnifying-glass"></i><p>No results for "${query}"</p></div>`; return; }
        const tracks = ir.map(fromItunes);
        queue = tracks; qIdx = 0;
        renderResults(body, tracks);
        return;
    }

    const tracks = results.map((v, i) => ({
        name: v.title || 'Unknown',
        artist: v.author || '',
        art: getThumb(v),
        ytQuery: v.title,
        _videoId: v.videoId
    }));
    queue = tracks; qIdx = 0;
    renderResults(body, tracks);
}

function renderResults(body, tracks) {
    body.innerHTML = `<div class="rgrid">${tracks.map((t, i) => {
        const ph = svgPH(t.name, COLORS[i % COLORS.length]);
        return `<div class="rcard" data-i="${i}">
      <img class="rart" src="${t.art}" loading="lazy" onerror="this.src='${ph}'">
      <button class="rplay"><i class="fa-solid fa-play"></i></button>
      <div class="rname">${t.name}</div>
      <div class="rmeta">${t.artist}</div>
    </div>`;
    }).join('')}</div>`;
    body.querySelectorAll('.rcard').forEach((c, i) => {
        const fn = () => { qIdx = i; playTrack(tracks[i]); };
        c.addEventListener('click', fn);
        c.querySelector('.rplay').addEventListener('click', e => { e.stopPropagation(); fn(); });
    });
}

qEl.addEventListener('input', e => {
    const q = e.target.value;
    xEl.classList.toggle('on', q.length > 0);
    clearTimeout(searchTimeout);
    if (!q.trim()) { showHome(); return; }
    searchTimeout = setTimeout(() => doSearch(q), 600);
});
xEl.addEventListener('click', () => { qEl.value = ''; xEl.classList.remove('on'); showHome(); qEl.focus(); });
document.getElementById('sb-search').addEventListener('click', e => { e.preventDefault(); qEl.focus(); });

// ═══════════════════════════════════════
// INIT
// ═══════════════════════════════════════
loadHome();