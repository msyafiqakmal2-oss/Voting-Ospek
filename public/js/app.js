import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getFirestore, collection, doc, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, orderBy, increment, arrayUnion, getDocs
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const COLLECTION_NAME = "ospek2027_proposals";
const LOCAL_FALLBACK_KEY = "unida_ospek_2027_firebase_fallback_v3";
const LOCKED_CAMPUS_STORAGE_KEY = "unida_ospek_2027_locked_campus_v1";
const ADMIN_PIN = "panitiaospek2027";
const MAX_VOTES_PER_CATEGORY = 3;

let db = null;
let isFirebaseReady = false;
let proposalsCache = [];
let activeCategory = "all";
let pendingFiles = [];
let currentDetailId = null;
let currentModalTab = "presentation";
let currentSlideIndex = 0;
let votingChartInstance = null;
let donutChartInstance = null;
let pendingCampusCandidate = "";
let pendingVotePayload = null;

function updateSyncBadge(connected) {
  const badge = document.getElementById("sync-status");
  if (!badge) return;
  if (connected) {
    badge.className = "hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full";
    badge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> Firebase Live Sync`;
  } else {
    badge.className = "hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 rounded-full";
    badge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span> Mode Lokal`;
  }
}

async function initFirebase() {
  const isConfigured = firebaseConfig && firebaseConfig.apiKey && !firebaseConfig.apiKey.includes("GANTI_DENGAN");
  if (!isConfigured) {
    updateSyncBadge(false);
    loadFallbackLocal();
    return;
  }
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    isFirebaseReady = true;
    updateSyncBadge(true);

    const q = query(collection(db, COLLECTION_NAME), orderBy("orderTs", "desc"));
    onSnapshot(q, (snapshot) => {
      proposalsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      updateQuotaDisplay();
      renderGallery();
      renderAdmin();
      if (currentDetailId) {
        const activeItem = proposalsCache.find(p => p.id === currentDetailId);
        if (activeItem) {
          const countEl = document.getElementById("mtab-votes-count");
          if (countEl) countEl.textContent = activeItem.votes || 0;
          if (currentModalTab === "voters") switchModalTab("voters");
        }
      }
    }, (err) => {
      console.error("Firestore error:", err);
      showToast("Gagal terhubung ke Firestore. Periksa Firestore Rules.");
      updateSyncBadge(false);
      loadFallbackLocal();
    });
  } catch (err) {
    updateSyncBadge(false);
    loadFallbackLocal();
  }
}

function loadFallbackLocal() {
  const saved = localStorage.getItem(LOCAL_FALLBACK_KEY);
  proposalsCache = saved ? JSON.parse(saved) : [];
  updateQuotaDisplay();
  renderGallery();
}

function saveFallbackLocal() {
  try { localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(proposalsCache)); } catch (e) {}
}

function getProposals() { return proposalsCache; }

function showToast(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove("hidden");
  setTimeout(() => toast.classList.add("hidden"), 3800);
}

function getCampusVotesUsedInCategory(campusName, categoryName) {
  if (!campusName) return 0;
  return getProposals()
    .filter(p => p.category === categoryName)
    .reduce((count, p) => {
      const votedByCampus = (p.voterLog || []).some(
        v => (v.voterId || "").toLowerCase() === campusName.toLowerCase()
      );
      return count + (votedByCampus ? 1 : 0);
    }, 0);
}

function hasCampusVotedProposal(campusName, proposal) {
  if (!campusName || !proposal) return false;
  return (proposal.voterLog || []).some(
    v => (v.voterId || "").toLowerCase() === campusName.toLowerCase()
  );
}

function applyLockedCampusState(campusName) {
  const selectEl = document.getElementById("voter-campus");
  if (!selectEl) return;

  const isValidOption = Array.from(selectEl.options).some(opt => opt.value === campusName);
  if (campusName && !isValidOption) {
    localStorage.removeItem(LOCKED_CAMPUS_STORAGE_KEY);
    campusName = "";
  }

  if (campusName) {
    selectEl.value = campusName;
    selectEl.disabled = true;
    selectEl.classList.remove("bg-white");
    selectEl.classList.add("bg-slate-100", "cursor-not-allowed", "opacity-95");

    const labelEl = document.querySelector('label[for="voter-campus"]');
    if (labelEl) {
      labelEl.innerHTML = `Identitas Kampus Pemilih <span class="ml-1.5 px-2 py-0.5 rounded bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 text-[9px]">🔒 TERKUNCI PERMANEN</span>`;
    }
  } else {
    selectEl.value = "";
    selectEl.disabled = false;
    selectEl.classList.remove("bg-slate-100", "cursor-not-allowed", "opacity-95");
    selectEl.classList.add("bg-white");

    const labelEl = document.querySelector('label[for="voter-campus"]');
    if (labelEl) {
      labelEl.textContent = "Identitas Kampus Pemilih";
    }
  }
  updateQuotaDisplay();
  renderGallery();
}

window.onCampusChange = function() {
  const savedLocked = localStorage.getItem(LOCKED_CAMPUS_STORAGE_KEY);
  const selectEl = document.getElementById("voter-campus");
  if (!selectEl) return;

  if (savedLocked) {
    applyLockedCampusState(savedLocked);
    return;
  }

  const chosen = selectEl.value.trim();
  if (!chosen) {
    updateQuotaDisplay();
    renderGallery();
    return;
  }

  pendingCampusCandidate = chosen;
  const namePreview = document.getElementById("confirm-campus-name");
  if (namePreview) namePreview.textContent = chosen;
  document.getElementById("campus-confirm-modal")?.classList.remove("hidden");
};

window.cancelCampusLock = function() {
  pendingCampusCandidate = "";
  const selectEl = document.getElementById("voter-campus");
  if (selectEl) selectEl.value = "";
  document.getElementById("campus-confirm-modal")?.classList.add("hidden");
  updateQuotaDisplay();
  renderGallery();
};

window.confirmCampusLock = function() {
  if (!pendingCampusCandidate) return;
  localStorage.setItem(LOCKED_CAMPUS_STORAGE_KEY, pendingCampusCandidate);
  document.getElementById("campus-confirm-modal")?.classList.add("hidden");
  applyLockedCampusState(pendingCampusCandidate);
  showToast(`Identitas "${pendingCampusCandidate}" telah dikunci permanen!`);
  pendingCampusCandidate = "";
};

window.unlockCampusDevice = function() {
  if (!confirm("Buka kunci pilihan kampus pada perangkat ini? (Gunakan hanya jika dibutuhkan panitia)")) return;
  localStorage.removeItem(LOCKED_CAMPUS_STORAGE_KEY);
  applyLockedCampusState("");
  showToast("Kunci kampus pada perangkat ini telah dibuka kembali.");
};

function updateQuotaDisplay() {
  const campus = document.getElementById("voter-campus")?.value || "";
  const box = document.getElementById("quota-indicator");
  if (!box) return;
  if (!campus) {
    box.innerHTML = `Pilih kampus untuk melihat sisa kuota ${MAX_VOTES_PER_CATEGORY} suara pada tiap kategori.`;
    return;
  }
  const uPpt = getCampusVotesUsedInCategory(campus, "PPT");
  const uPdf = getCampusVotesUsedInCategory(campus, "PDF");
  box.innerHTML = `
    <div class="grid grid-cols-2 gap-1.5 mt-1 text-center">
      <div class="bg-black/25 rounded-lg py-1 px-1.5">
        <span class="block text-[9px] text-cyan-200">PPT</span>
        <strong class="text-xs text-[#FDE047]">${MAX_VOTES_PER_CATEGORY - uPpt}/${MAX_VOTES_PER_CATEGORY} sisa</strong>
      </div>
      <div class="bg-black/25 rounded-lg py-1 px-1.5">
        <span class="block text-[9px] text-cyan-200">PDF</span>
        <strong class="text-xs text-[#FDE047]">${MAX_VOTES_PER_CATEGORY - uPdf}/${MAX_VOTES_PER_CATEGORY} sisa</strong>
      </div>
    </div>
  `;
}

window.switchTab = function(tab) {
  document.querySelectorAll(".tab-section").forEach(el => el.classList.add("hidden"));
  document.querySelectorAll(".nav-btn").forEach(el => el.classList.remove("active"));
  document.getElementById(`tab-${tab}`)?.classList.remove("hidden");
  document.getElementById(`nav-${tab}`)?.classList.add("active");
  if (tab === "gallery") renderGallery();
  if (tab === "admin") renderAdmin();
};

window.setCategoryFilter = function(cat) {
  activeCategory = cat;
  document.querySelectorAll(".cat-pill").forEach(btn => btn.classList.toggle("active", btn.dataset.cat === cat));
  renderGallery();
};

function setupDropZone() {
  const dropZone = document.getElementById("drop-zone");
  const fileInput = document.getElementById("file-input");
  if (!dropZone || !fileInput) return;
  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("border-[#0097B2]", "bg-cyan-100/70"); });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("border-[#0097B2]", "bg-cyan-100/70"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("border-[#0097B2]", "bg-cyan-100/70");
    if (e.dataTransfer.files?.length > 0) handleMultipleFiles(e.dataTransfer.files);
  });
}

window.handleFileSelect = function(e) {
  if (e.target.files?.length > 0) handleMultipleFiles(e.target.files);
};

async function extractPdfPages(file, maxPages = 15) {
  if (!window.pdfjsLib) return [];
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const total = Math.min(pdf.numPages, maxPages);
  const slides = [];

  for (let i = 1; i <= total; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1.0 });
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: ctx, viewport }).promise;

    const rawDataUrl = canvas.toDataURL("image/jpeg", 0.72);
    const compressed = await compressImageDataUrl(rawDataUrl, 680, 0.68);
    slides.push({
      slideNum: i,
      title: `Halaman ${i} — ${file.name}`,
      subtitle: `PDF • Halaman ${i} dari ${pdf.numPages}`,
      paragraphs: [],
      slideExplanation: `Halaman ${i}`,
      images: [compressed],
      isFullSlideImage: true
    });
  }
  return slides;
}

async function handleMultipleFiles(fileList) {
  const allowed = ["PPTX", "PPT", "PDF", "PNG", "JPG", "JPEG", "SVG"];
  const sortedFiles = Array.from(fileList).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  for (const file of sortedFiles) {
    const ext = file.name.split(".").pop().toUpperCase();
    if (!allowed.includes(ext)) { showToast(`File "${file.name}" dilewati.`); continue; }
    const sizeMB = (file.size / (1024 * 1024)).toFixed(2) + " MB";
    let slides = [];
    let extractedImages = [];
    let compressedImgUrl = null;

    if (["PNG", "JPG", "JPEG"].includes(ext)) {
      const rawUrl = await readFileAsDataURL(file);
      compressedImgUrl = await compressImageDataUrl(rawUrl, 850, 0.78);
    } else if (ext === "SVG") {
      const rawUrl = await readFileAsDataURL(file);
      if (rawUrl.length < 250000) compressedImgUrl = rawUrl;
    } else if (ext === "PDF") {
      try {
        showToast(`Merender halaman PDF "${file.name}"...`);
        slides = await extractPdfPages(file, 25);
        if (slides.length === 0) {
          showToast(`PDF "${file.name}" gagal dirender. Pastikan PDF tidak terkunci password.`);
        }
      } catch (err) {
        console.warn("PDF render error:", err);
        showToast(`Gagal membaca PDF "${file.name}".`);
      }
    } else if (ext === "PPTX" && typeof JSZip !== "undefined") {
      try {
        showToast(`Mengekstrak slide dari "${file.name}"...`);
        const parsed = await extractPptxDeep(file);
        slides = parsed.slides;
        extractedImages = parsed.images;
      } catch (err) { console.warn(err); }
    } else if (ext === "PPT") {
      showToast(`Format .PPT lama tidak bisa diekstrak otomatis. Convert dulu ke .PPTX atau PDF/JPG!`);
    }

    pendingFiles.push({ fileName: file.name, fileType: ext, fileSize: sizeMB, fileDataUrl: compressedImgUrl, slides, extractedImages });
  }
  renderDroppedFilesList();
}

function readFileAsDataURL(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

function compressImageDataUrl(dataUrl, maxDim = 800, quality = 0.75) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function extractPptxDeep(file) {
  const zip = await JSZip.loadAsync(file);
  const parser = new DOMParser();
  const slideFiles = Object.keys(zip.files)
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));

  const mediaCache = {};
  const allMediaKeys = Object.keys(zip.files).filter(name => /^ppt\/media\/.+\.(png|jpg|jpeg|gif|webp)$/i.test(name));
  for (const mKey of allMediaKeys) {
    const b64 = await zip.files[mKey].async("base64");
    const ext = mKey.split(".").pop().toLowerCase();
    const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    mediaCache[mKey] = await compressImageDataUrl(`data:${mime};base64,${b64}`, 680, 0.7);
  }

  const slideMediaMap = {};
  const mediaUsageCount = {};
  for (let i = 0; i < slideFiles.length; i++) {
    const slideNum = i + 1;
    const relPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    const mediaList = [];
    if (zip.files[relPath]) {
      const relXml = await zip.files[relPath].async("text");
      const relDoc = parser.parseFromString(relXml, "application/xml");
      for (const r of Array.from(relDoc.getElementsByTagName("Relationship"))) {
        const target = r.getAttribute("Target") || "";
        const type = r.getAttribute("Type") || "";
        if (target.includes("../media/") && type.includes("image")) {
          const normalized = "ppt/" + target.replace("../", "");
          if (mediaCache[normalized] && !mediaList.includes(normalized)) {
            mediaList.push(normalized);
            mediaUsageCount[normalized] = (mediaUsageCount[normalized] || 0) + 1;
          }
        }
      }
    }
    slideMediaMap[slideNum] = mediaList;
  }

  // Jangan buang gambar yang dipakai di banyak slide (bisa jadi itu background/desain utama slide)
  const templateMediaSet = new Set();
  const slides = [];
  const contentImagesSet = new Set();

  for (let i = 0; i < slideFiles.length; i++) {
    const slideNum = i + 1;
    const xmlText = await zip.files[slideFiles[i]].async("text");
    const xmlDoc = parser.parseFromString(xmlText, "application/xml");
    const paragraphs = [];
    for (const p of Array.from(xmlDoc.getElementsByTagName("a:p"))) {
      const runs = Array.from(p.getElementsByTagName("a:t")).map(t => t.textContent).join("").trim();
      if (runs) paragraphs.push(runs);
    }
    const meaningfulParas = paragraphs.filter(p => !/^\d{1,2}$/.test(p));
    const pageNumberBadge = paragraphs.find(p => /^\d{1,2}$/.test(p)) || String(slideNum).padStart(2, "0");
    const title = meaningfulParas[0] || `Slide ${pageNumberBadge}`;
    const bodyParagraphs = meaningfulParas.slice(1);

    const rawMediaKeys = slideMediaMap[slideNum] || [];
    const nonTemplateKeys = rawMediaKeys.filter(k => !templateMediaSet.has(k));
    const finalKeys = nonTemplateKeys.length > 0 ? nonTemplateKeys : rawMediaKeys;
    const slideImages = finalKeys.map(k => {
      if (!templateMediaSet.has(k)) contentImagesSet.add(mediaCache[k]);
      return mediaCache[k];
    });

    slides.push({
      slideNum,
      title,
      subtitle: `Slide #${pageNumberBadge} • Presentasi OSPEK 2027`,
      paragraphs: bodyParagraphs.length > 0 ? bodyParagraphs : ["Slide gambar presentasi OSPEK 2027."],
      slideExplanation: `Slide #${slideNum}: ${title}`,
      images: slideImages
    });
  }
  return { slides, images: Array.from(contentImagesSet) };
}

function renderDroppedFilesList() {
  const badge = document.getElementById("file-count-badge");
  if (badge) badge.textContent = `${pendingFiles.length} gambar/file dipilih`;
  const container = document.getElementById("dropped-files-list");
  if (!container) return;
  container.innerHTML = pendingFiles.map((f, idx) => `
    <div class="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
      <div class="flex items-center gap-3 min-w-0">
        ${f.fileDataUrl ? `<img src="${f.fileDataUrl}" class="w-12 h-9 object-cover rounded border border-slate-200 shrink-0" />` : `<span class="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-[#0B2545] text-white shrink-0">${f.fileType}</span>`}
        <div class="min-w-0">
          <p class="text-xs font-bold text-slate-800 truncate">Slide #${idx + 1} — ${f.fileName}</p>
          <p class="text-[11px] text-slate-500">Ukuran: ${f.fileSize} • ${(f.slides || []).length || (f.fileDataUrl ? 1 : 0)} halaman</p>
        </div>
      </div>
      <button type="button" onclick="removePendingFile(${idx})" class="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold hover:bg-rose-100 shrink-0">Hapus</button>
    </div>
  `).join("");
}

window.removePendingFile = function(index) { pendingFiles.splice(index, 1); renderDroppedFilesList(); };

async function shrinkProposalIfTooBig(propObj) {
  propObj.files.forEach(f => {
    if (f.slides && f.slides.length > 0 && f.extractedImages) {
      f.extractedImages = [];
    }
  });

  let sizeBytes = new Blob([JSON.stringify(propObj)]).size;
  if (sizeBytes <= 850000) return propObj;

  for (const dim of [600, 480, 380]) {
    for (const f of propObj.files) {
      if (f.fileDataUrl && f.fileDataUrl.startsWith("data:image")) {
        f.fileDataUrl = await compressImageDataUrl(f.fileDataUrl, dim, 0.62);
      }
      if (f.slides) {
        for (const s of f.slides) {
          if (s.images && s.images.length > 0) {
            const resized = [];
            for (const imgUrl of s.images) {
              resized.push(await compressImageDataUrl(imgUrl, dim, 0.62));
            }
            s.images = resized;
          }
        }
      }
    }
    sizeBytes = new Blob([JSON.stringify(propObj)]).size;
    if (sizeBytes <= 880000) break;
  }
  return propObj;
}

window.submitProposal = async function(e) {
  e.preventDefault();
  if (pendingFiles.length === 0) { showToast("Silakan unggah minimal 1 gambar slide terlebih dahulu!"); return; }
  const submitBtn = document.getElementById("submit-btn");
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Mengoptimalkan & Mempublikasikan..."; }

  const ownerCampus = document.getElementById("prop-campus").value;
  const category = document.getElementById("prop-category").value;
  const rawName = (document.getElementById("prop-name")?.value || "").trim();
  const autoName = rawName || `${category} — ${ownerCampus}`;
  const rawTagline = (document.getElementById("prop-tagline")?.value || "").trim();
  const rawAuthor = (document.getElementById("prop-author")?.value || "").trim();
  const rawLogoMeaning = (document.getElementById("prop-logo-meaning")?.value || "").trim();
  const rawDesc = (document.getElementById("prop-desc")?.value || "").trim();

  const id = "prop-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
  let newProp = {
    id, orderTs: Date.now(),
    name: autoName,
    tagline: rawTagline || `Usulan ${category} dari ${ownerCampus}`,
    category,
    author: rawAuthor || `Delegasi ${ownerCampus}`,
    studentClass: ownerCampus,
    ownerCampus: ownerCampus,
    logoMeaning: rawLogoMeaning,
    description: rawDesc || `Materi slide ${category} yang diajukan oleh ${ownerCampus}. Klik gambar untuk memperbesar.`,
    files: [...pendingFiles],
    votes: 0, voterLog: [], visible: true,
    createdAt: new Date().toISOString().split("T")[0]
  };

  try {
    newProp = await shrinkProposalIfTooBig(newProp);
    const finalBytes = new Blob([JSON.stringify(newProp)]).size;

    if (finalBytes > 1000000) {
      alert("Total ukuran gambar terlalu besar (" + (finalBytes / 1024).toFixed(0) + " KB) melewati batas 1 MB database. Bagi menjadi 2 unggahan atau kurangi jumlah gambar per unggahan.");
      return;
    }

    if (isFirebaseReady && db) {
      await setDoc(doc(db, COLLECTION_NAME, id), newProp);
    } else {
      proposalsCache.unshift(newProp);
      saveFallbackLocal();
      renderGallery();
    }
    document.getElementById("drop-form").reset();
    pendingFiles = [];
    renderDroppedFilesList();
    showToast(`Berhasil! "${newProp.name}" sudah tampil di galeri.`);
    renderAdmin();
  } catch (err) {
    alert("Gagal mengunggah ke Firebase: " + err.message);
  } finally {
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "+ Publikasikan Slide ke Galeri Voting"; }
  }
};

function getUnifiedSlides(item) {
  const files = item.files || [];
  const unified = [];
  let counter = 1;

  for (const f of files) {
    if (f.slides && f.slides.length > 0) {
      for (const s of f.slides) {
        unified.push({ ...s, slideNum: counter++, sourceFile: f.fileName });
      }
    } else if (["PNG", "JPG", "JPEG", "SVG"].includes(f.fileType) && f.fileDataUrl) {
      unified.push({
        slideNum: counter++,
        title: f.fileName.replace(/\.[^/.]+$/, ""),
        subtitle: `${item.category} • ${item.ownerCampus || item.studentClass}`,
        paragraphs: [],
        slideExplanation: `Slide #${counter - 1} (${f.fileName})`,
        images: [f.fileDataUrl],
        sourceFile: f.fileName,
        isFullSlideImage: true
      });
    }
  }
  return unified;
}

function getCardBanner(item) {
  const unifiedSlides = getUnifiedSlides(item);
  const firstSlideWithImg = unifiedSlides.find(s => s.images && s.images.length > 0);
  const totalCount = unifiedSlides.length || (item.files || []).length;

  if (firstSlideWithImg) {
    const badgeLabel = totalCount > 1 ? `${totalCount} SLIDE GAMBAR` : `SLIDE GAMBAR`;
    const actionLabel = totalCount > 1 ? `Klik Geser ${totalCount} Slide →` : `Klik Perbesar Slide →`;
    return `
      <div class="w-full h-full relative bg-slate-900 flex items-center justify-center overflow-hidden group">
        <img src="${firstSlideWithImg.images[0]}" class="w-full h-full object-contain transition group-hover:scale-105" />
        <span class="absolute top-3 left-3 px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-[#0B2545]/90 text-[#FDE047] border border-white/20 shadow">${badgeLabel}</span>
        <span class="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-black/80 text-cyan-200">${actionLabel}</span>
      </div>`;
  }

  return `
    <div class="w-full h-full bg-gradient-to-br from-[#0B2545] via-[#133B6B] to-[#0097B2] p-5 flex flex-col justify-between text-white relative overflow-hidden group">
      <div class="my-auto text-center z-10">
        <p class="text-[10px] uppercase tracking-widest text-cyan-200 mb-1">OSPEK 2027 • ${item.ownerCampus || item.studentClass}</p>
        <h4 class="text-xl font-extrabold tracking-wide text-[#FDE047] uppercase">${item.name}</h4>
      </div>
    </div>`;
}

window.renderGallery = function() {
  const grid = document.getElementById("gallery-grid");
  if (!grid) return;
  const query = (document.getElementById("search-input")?.value || "").toLowerCase();
  const selectedCampus = document.getElementById("voter-campus")?.value || "";
  const allProposals = getProposals();

  const list = allProposals.filter(item => {
    const matchVis = item.visible !== false;
    const matchCat = activeCategory === "all" || item.category === activeCategory;
    const matchQ = (item.name || "").toLowerCase().includes(query) ||
      (item.tagline || "").toLowerCase().includes(query) ||
      (item.ownerCampus || item.studentClass || "").toLowerCase().includes(query);
    return matchVis && matchCat && matchQ;
  });

  if (list.length === 0) {
    grid.innerHTML = `<div class="col-span-full text-center py-12 bg-white rounded-2xl border border-slate-200 text-slate-500 text-sm">Belum ada slide ajuan pada kategori ini.</div>`;
    return;
  }

  grid.innerHTML = list.map(item => {
    const votes = item.votes || 0;
    const owner = item.ownerCampus || item.studentClass || "";
    const isFullDeck = item.category === "Keseluruhan Slide";
    const catTotalVotes = allProposals.filter(p => p.category === item.category).reduce((s, p) => s + (p.votes || 0), 0);
    const pct = catTotalVotes > 0 ? Math.round((votes / catTotalVotes) * 100) : 0;
    const totalSlides = getUnifiedSlides(item).length;

    const isOwnCampus = selectedCampus && owner.toLowerCase() === selectedCampus.toLowerCase();
    const alreadyVoted = hasCampusVotedProposal(selectedCampus, item);

    let voteBtnHtml = `<button type="button" onclick="voteProposal('${item.id}')" class="px-4 py-2 rounded-xl bg-[#0B2545] hover:bg-[#0097B2] text-white text-xs font-bold transition shadow-sm">Vote Ajuan</button>`;
    if (isFullDeck) {
      voteBtnHtml = `<button type="button" onclick="openDetail('${item.id}', 'presentation')" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition">Buka Semua Slide</button>`;
    } else if (isOwnCampus) {
      voteBtnHtml = `<button type="button" disabled title="Tidak dapat memilih ajuan kampus sendiri" class="px-3.5 py-2 rounded-xl bg-slate-200 text-slate-500 text-xs font-bold cursor-not-allowed">Karya Sendiri</button>`;
    } else if (alreadyVoted) {
      voteBtnHtml = `<button type="button" disabled class="px-3.5 py-2 rounded-xl bg-emerald-100 text-emerald-700 text-xs font-bold cursor-default">✓ Sudah Divote</button>`;
    }

    return `
      <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm hover:shadow-md hover:border-[#0097B2]/50 transition flex flex-col justify-between">
        <div>
          <div class="h-52 bg-slate-900 border-b border-slate-200 relative cursor-pointer" onclick="openDetail('${item.id}', 'presentation')">${getCardBanner(item)}</div>
          <div class="p-4">
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${isFullDeck ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-cyan-50 text-[#0097B2] border-cyan-200"} border">${item.category}</span>
              <span class="px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-slate-100 text-slate-800">${owner}</span>
            </div>
            <h3 class="text-base font-extrabold text-[#0B2545] cursor-pointer hover:text-[#0097B2]" onclick="openDetail('${item.id}', 'presentation')">${item.name}</h3>
            ${!isFullDeck ? `
              <div class="mt-3 pt-2.5 border-t border-slate-100">
                <div class="flex items-center justify-between text-[11px] mb-1">
                  <span class="text-slate-500 font-medium">Dukungan Sesi (${pct}%)</span>
                  <span class="text-[#0097B2] font-bold">${totalSlides} Slide</span>
                </div>
                <div class="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden"><div class="h-full bg-gradient-to-r from-[#0B2545] to-[#0097B2]" style="width: ${pct}%"></div></div>
              </div>
            ` : `<p class="text-xs text-slate-500 mt-1.5">Presentasi lengkap (${totalSlides} slide) sebagai bahan pertimbangan sidang.</p>`}
          </div>
        </div>
        <div class="px-4 pb-4 flex items-center justify-between gap-2">
          ${!isFullDeck
            ? `<div><span class="text-2xl font-extrabold text-[#0097B2]">${votes}</span><span class="text-xs text-slate-500 font-medium"> suara</span></div>`
            : `<span class="text-xs font-bold text-amber-600">Materi Presentasi</span>`
          }
          <div class="flex items-center gap-2">
            <button type="button" onclick="openDetail('${item.id}', 'presentation')" class="px-3.5 py-2 rounded-xl border border-cyan-200 bg-cyan-50/70 hover:bg-cyan-100 text-xs font-bold text-[#0B2545] transition">Perbesar</button>
            ${voteBtnHtml}
          </div>
        </div>
      </div>`;
  }).join("");
};

window.openDetail = function(id, defaultTab = "presentation") {
  const item = getProposals().find(p => p.id === id);
  if (!item) return;
  currentDetailId = id;
  currentSlideIndex = 0;
  const files = item.files || [];
  const owner = item.ownerCampus || item.studentClass || "";
  const isFullDeck = item.category === "Keseluruhan Slide";
  const totalSlides = getUnifiedSlides(item).length;
  const selectedCampus = document.getElementById("voter-campus")?.value || "";
  const isOwnCampus = selectedCampus && owner.toLowerCase() === selectedCampus.toLowerCase();
  const alreadyVoted = hasCampusVotedProposal(selectedCampus, item);

  document.getElementById("modal-badge").textContent = `${item.category} • Pengusul: ${owner}`;
  document.getElementById("modal-title").textContent = item.name;
  document.getElementById("mtab-slides-count").textContent = totalSlides;
  document.getElementById("mtab-files-count").textContent = files.length;
  document.getElementById("mtab-votes-count").textContent = item.votes || 0;

  let modalVoteAction = `<button type="button" onclick="voteFromModal('${item.id}')" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0B2545] to-[#0097B2] text-white text-xs font-bold shadow-md hover:opacity-95 transition">✓ Vote Ajuan Ini</button>`;
  if (isFullDeck) {
    modalVoteAction = `<span class="px-4 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">Mode Presentasi Keseluruhan Slide</span>`;
  } else if (isOwnCampus) {
    modalVoteAction = `<span class="px-4 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">Tidak dapat memilih karya kampus sendiri (${owner})</span>`;
  } else if (alreadyVoted) {
    modalVoteAction = `<span class="px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">✓ ${selectedCampus} sudah memilih ajuan ini</span>`;
  }

  document.getElementById("modal-footer").innerHTML = `
    <div class="flex items-center gap-3">
      ${!isFullDeck ? `<div class="px-3.5 py-1.5 rounded-xl bg-cyan-50 border border-cyan-200"><span class="text-lg font-extrabold text-[#0097B2]">${item.votes || 0}</span><span class="text-xs font-semibold text-slate-600 ml-1">Total Suara</span></div>` : ""}
      ${(!isFullDeck && !isOwnCampus && !alreadyVoted) ? `<input type="text" id="modal-vote-note" placeholder="Catatan alasan kampus memilih (opsional)..." class="hidden sm:block bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs w-64 focus:outline-none focus:border-[#0097B2]" />` : ""}
    </div>
    <div class="flex items-center gap-2">
      <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-100">Tutup</button>
      ${modalVoteAction}
    </div>`;

  document.getElementById("detail-modal").classList.remove("hidden");
  switchModalTab(defaultTab);
};

window.switchModalTab = function(tabName) {
  currentModalTab = tabName;
  document.querySelectorAll(".modal-tab").forEach(btn => btn.classList.remove("active"));
  document.getElementById(`mtab-${tabName}`)?.classList.add("active");
  const item = getProposals().find(p => p.id === currentDetailId);
  if (!item) return;
  const body = document.getElementById("modal-body");
  const files = item.files || [];

  if (tabName === "presentation") {
    const allSlides = getUnifiedSlides(item);
    if (allSlides.length > 0) {
      const safeIdx = Math.min(currentSlideIndex, allSlides.length - 1);
      const slide = allSlides[safeIdx];
      const slideImgs = slide.images?.length > 0 ? slide.images : [];

      const thumbnailsHtml = allSlides.map((s, idx) => `
        <button type="button" onclick="goToSlide(${idx})" class="px-3 py-1.5 rounded-lg text-xs font-bold border transition shrink-0 ${idx === safeIdx ? "bg-[#0097B2] text-white border-[#0097B2] shadow-sm" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"}">
          Slide ${s.slideNum}
        </button>`).join("");

      const mainSlideDisplay = slide.isFullSlideImage && slideImgs.length > 0
        ? `<div class="bg-slate-900 p-4 sm:p-6 flex flex-col items-center justify-center min-h-[340px]">
             <div onclick="openZoom('${slideImgs[0]}', 'Slide #${slide.slideNum} — ${item.name}')" class="cursor-zoom-in group flex flex-col items-center">
               <img src="${slideImgs[0]}" class="max-h-[58vh] w-auto object-contain rounded-xl shadow-2xl border border-white/10" />
               <span class="text-xs font-bold text-cyan-200 mt-3 group-hover:underline">🔍 Klik gambar slide untuk memperbesar layar penuh</span>
             </div>
           </div>`
        : `<div class="bg-gradient-to-br from-[#0B2545] via-[#133B6B] to-[#0097B2] text-white p-6 sm:p-8 min-h-[280px] grid grid-cols-1 ${slideImgs.length > 0 ? "lg:grid-cols-12" : ""} gap-6 items-center">
             <div class="${slideImgs.length > 0 ? "lg:col-span-6" : ""} space-y-3">
               <h4 class="text-xl sm:text-2xl font-extrabold text-[#FDE047] leading-snug">${slide.title}</h4>
               <div class="space-y-2 text-xs sm:text-sm text-white/95 leading-relaxed">${(slide.paragraphs || []).map(p => `<p>${p}</p>`).join("")}</div>
             </div>
             ${slideImgs.length > 0 ? `<div class="lg:col-span-6 flex flex-col items-center"><div onclick="openZoom('${slideImgs[0]}', 'Slide #${slide.slideNum}')" class="bg-white p-3 rounded-2xl shadow-xl cursor-zoom-in"><img src="${slideImgs[0]}" class="max-h-64 w-auto object-contain rounded-xl" /></div></div>` : ""}
           </div>`;

      body.innerHTML = `
        <div class="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
          <div class="bg-slate-100 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="px-2.5 py-1 rounded-lg bg-[#0B2545] text-[#FDE047] text-[10px] font-extrabold">SLIDE ${safeIdx + 1} / ${allSlides.length}</span>
              <span class="text-xs font-bold text-slate-700">${slide.title}</span>
            </div>
            ${allSlides.length > 1 ? `
              <div class="flex items-center gap-2">
                <button type="button" onclick="changeSlide(-1, ${allSlides.length})" class="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-sm">← Sebelumnya</button>
                <button type="button" onclick="changeSlide(1, ${allSlides.length})" class="px-3.5 py-1.5 rounded-xl bg-[#0B2545] text-white text-xs font-bold hover:bg-[#0097B2] shadow-sm">Slide Berikutnya →</button>
              </div>
            ` : ""}
          </div>
          ${mainSlideDisplay}
          ${allSlides.length > 1 ? `
            <div class="bg-cyan-50/60 px-5 py-3 border-t border-slate-200 flex items-center gap-1.5 overflow-x-auto">
              ${thumbnailsHtml}
            </div>
          ` : ""}
        </div>`;
    } else {
      body.innerHTML = `<p class="text-sm text-slate-500">Tidak ada gambar slide terlampir.</p>`;
    }
  } else if (tabName === "files") {
    body.innerHTML = `<div class="space-y-2.5">${files.map(f => `<div class="flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-200"><div class="flex items-center gap-3 min-w-0"><span class="px-2.5 py-1 rounded-lg bg-[#0B2545] text-white text-xs font-extrabold">${f.fileType}</span><div class="min-w-0"><p class="text-xs sm:text-sm font-bold text-slate-800 truncate">${f.fileName}</p><p class="text-[11px] text-slate-500">Ukuran: ${f.fileSize}</p></div></div>${f.fileDataUrl ? `<a href="${f.fileDataUrl}" download="${f.fileName}" class="px-4 py-2 rounded-xl bg-[#0097B2] text-white text-xs font-bold hover:opacity-90 shrink-0">Unduh Gambar</a>` : `<span class="text-[11px] text-slate-400 italic">Tersinkron di Cloud</span>`}</div>`).join("")}</div>`;
  } else if (tabName === "voters") {
    const logs = [...(item.voterLog || [])].reverse();
    body.innerHTML = `
      <div>
        <h4 class="text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">Daftar Kampus Pemilih (${logs.length} Kampus)</h4>
        ${logs.length === 0 ? `<p class="text-xs text-slate-500 bg-slate-50 p-4 rounded-2xl border border-slate-200">Belum ada kampus yang memilih ajuan ini.</p>` : `<div class="space-y-2 max-h-64 overflow-y-auto pr-1">${logs.map((log, i) => `<div class="p-3 rounded-xl bg-white border border-slate-200 flex items-start justify-between gap-3"><div><p class="text-xs font-bold text-[#0B2545]">#${logs.length - i} • ${log.voterId}</p>${log.note ? `<p class="text-xs text-slate-600 italic mt-0.5">"${log.note}"</p>` : ""}</div><span class="text-[10px] text-slate-400 shrink-0">${log.time}</span></div>`).join("")}</div>`}
      </div>`;
  }
};

window.changeSlide = function(delta, total) { currentSlideIndex = (currentSlideIndex + delta + total) % total; switchModalTab("presentation"); };
window.goToSlide = function(index) { currentSlideIndex = index; switchModalTab("presentation"); };
window.openZoom = function(url, caption) { document.getElementById("zoom-img").src = url; document.getElementById("zoom-caption").textContent = caption; document.getElementById("zoom-modal").classList.remove("hidden"); };
window.closeZoom = function() { document.getElementById("zoom-modal").classList.add("hidden"); };
window.closeModal = function() { document.getElementById("detail-modal").classList.add("hidden"); currentDetailId = null; };

window.voteFromModal = function(id) {
  const note = (document.getElementById("modal-vote-note")?.value || "").trim();
  window.voteProposal(id, note, true);
};

window.voteProposal = function(id, note = "", fromModal = false) {
  const campusSelect = document.getElementById("voter-campus");
  const voterCampus = campusSelect ? campusSelect.value.trim() : "";

  if (!voterCampus) {
    showToast("Pilih Identitas Kampus Anda terlebih dahulu di bagian atas!");
    campusSelect?.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return false;
  }

  const target = proposalsCache.find(p => p.id === id);
  if (!target) return false;
  if (target.category === "Keseluruhan Slide") return false;

  const owner = target.ownerCampus || target.studentClass || "";
  if (owner.toLowerCase() === voterCampus.toLowerCase()) {
    showToast(`Ditolak! ${voterCampus} tidak diperbolehkan memilih ajuan milik sendiri.`);
    return false;
  }

  if (hasCampusVotedProposal(voterCampus, target)) {
    showToast(`${voterCampus} sudah memilih ajuan "${target.name}"!`);
    return false;
  }

  const usedInCategory = getCampusVotesUsedInCategory(voterCampus, target.category);
  if (usedInCategory >= MAX_VOTES_PER_CATEGORY) {
    showToast(`Kuota habis! ${voterCampus} sudah menggunakan ${MAX_VOTES_PER_CATEGORY} suara di kategori "${target.category}".`);
    return false;
  }

  const sisaSebelum = MAX_VOTES_PER_CATEGORY - usedInCategory;
  const sisaSesudah = sisaSebelum - 1;

  pendingVotePayload = { id, note, fromModal, voterCampus, target, usedInCategory };

  const nameEl = document.getElementById("vconfirm-proposal-name");
  const metaEl = document.getElementById("vconfirm-proposal-meta");
  const quotaEl = document.getElementById("vconfirm-quota-text");

  if (nameEl) nameEl.textContent = target.name;
  if (metaEl) metaEl.textContent = `Kategori: ${target.category} • Pengusul: ${owner}`;
  if (quotaEl) {
    quotaEl.textContent = `Sisa kuota ${voterCampus} di kategori ini: ${sisaSebelum}/${MAX_VOTES_PER_CATEGORY} → menjadi ${sisaSesudah}/${MAX_VOTES_PER_CATEGORY} setelah vote.`;
  }

  document.getElementById("vote-confirm-modal")?.classList.remove("hidden");
  return false;
};

window.cancelVoteConfirm = function() {
  pendingVotePayload = null;
  document.getElementById("vote-confirm-modal")?.classList.add("hidden");
};

window.executeConfirmedVote = async function() {
  if (!pendingVotePayload) return;
  const { id, note, fromModal, voterCampus, target, usedInCategory } = pendingVotePayload;
  document.getElementById("vote-confirm-modal")?.classList.add("hidden");
  pendingVotePayload = null;

  const now = new Date();
  const timeStr =
    now.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" }) +
    ", " +
    now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const logEntry = { voterId: voterCampus, time: timeStr, note };

  try {
    if (isFirebaseReady && db) {
      await updateDoc(doc(db, COLLECTION_NAME, id), {
        votes: increment(1),
        voterLog: arrayUnion(logEntry)
      });
    } else {
      target.votes = (target.votes || 0) + 1;
      if (!target.voterLog) target.voterLog = [];
      target.voterLog.push(logEntry);
      saveFallbackLocal();
      updateQuotaDisplay();
      renderGallery();
    }
    const sisa = MAX_VOTES_PER_CATEGORY - (usedInCategory + 1);
    showToast(`Berhasil! Suara ${voterCampus} untuk "${target.name}" dicatat (Sisa kuota kategori ini: ${sisa}).`);
    if (fromModal) openDetail(id, "voters");
  } catch (err) {
    showToast("Gagal mengirim suara: " + err.message);
  }
};

window.unlockAdmin = function() {
  if (document.getElementById("admin-pin").value === ADMIN_PIN) {
    document.getElementById("admin-lock").classList.add("hidden");
    document.getElementById("admin-dashboard").classList.remove("hidden");
    renderAdmin();
  } else {
    showToast("PIN Admin salah! Akses ditolak.");
  }
};

window.renderAdminChart = function() {
  const canvas = document.getElementById("voting-chart");
  if (!canvas || typeof Chart === "undefined") return;

  const filterCat = document.getElementById("chart-category-filter")?.value || "all";
  let list = getProposals().filter(p => p.category !== "Keseluruhan Slide");
  if (filterCat !== "all") {
    list = list.filter(p => p.category === filterCat);
  }
  list.sort((a, b) => (b.votes || 0) - (a.votes || 0));

  const labels = list.map(p => `${p.name} (${p.ownerCampus || p.studentClass})`);
  const dataVotes = list.map(p => p.votes || 0);
  const bgColors = list.map(p => {
    if (p.category === "PPT") return "#0B2545";
    if (p.category === "PDF") return "#0097B2";
    return "#D97706";
  });

  if (votingChartInstance) votingChartInstance.destroy();

  votingChartInstance = new Chart(canvas.getContext("2d"), {
    type: "bar",
    data: {
      labels,
      datasets: [{
        label: "Jumlah Suara Kampus",
        data: dataVotes,
        backgroundColor: bgColors,
        borderRadius: 8,
        maxBarThickness: 48
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            afterLabel: function(ctx) {
              const item = list[ctx.dataIndex];
              return item ? `Kategori: ${item.category}` : "";
            }
          }
        }
      },
      scales: {
        y: { beginAtZero: true, ticks: { stepSize: 1, precision: 0 } },
        x: { ticks: { font: { size: 11, weight: "bold" } } }
      }
    }
  });
};

window.renderCategoryDonutAndPodium = function() {
  const votableList = [...getProposals()]
    .filter(p => p.category !== "Keseluruhan Slide")
    .sort((a, b) => (b.votes || 0) - (a.votes || 0));

  const donutCanvas = document.getElementById("category-donut-chart");
  if (donutCanvas && typeof Chart !== "undefined") {
    const countCat = (cat) => votableList
      .filter(p => p.category === cat)
      .reduce((sum, p) => sum + (p.votes || 0), 0);

    const dataCats = [
      countCat("PPT"),
      countCat("PDF")
    ];

    if (donutChartInstance) donutChartInstance.destroy();
    donutChartInstance = new Chart(donutCanvas.getContext("2d"), {
      type: "doughnut",
      data: {
        labels: ["PPT", "PDF"],
        datasets: [{
          data: dataCats,
          backgroundColor: ["#0B2545", "#0097B2"],
          borderWidth: 2,
          borderColor: "#FFFFFF",
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "62%",
        plugins: {
          legend: { display: false }
        }
      }
    });
  }

  const podiumEl = document.getElementById("admin-podium");
  if (!podiumEl) return;

  const top3 = votableList.slice(0, 3);
  const totalAllVotes = votableList.reduce((sum, p) => sum + (p.votes || 0), 0);
  const medals = [
    { badge: "🥇 PERINGKAT #1", bg: "from-amber-50 to-white border-amber-300", text: "text-amber-700" },
    { badge: "🥈 PERINGKAT #2", bg: "from-slate-50 to-white border-slate-300", text: "text-slate-600" },
    { badge: "🥉 PERINGKAT #3", bg: "from-orange-50 to-white border-orange-200", text: "text-orange-700" }
  ];

  podiumEl.innerHTML = top3.map((item, idx) => {
    const votes = item.votes || 0;
    const pct = totalAllVotes > 0 ? Math.round((votes / totalAllVotes) * 100) : 0;
    const style = medals[idx];
    return `
      <div class="bg-gradient-to-br ${style.bg} border rounded-2xl p-4 shadow-sm space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-extrabold ${style.text}">${style.badge}</span>
          <span class="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-bold text-slate-600">${item.category}</span>
        </div>
        <div>
          <p class="text-sm font-extrabold text-[#0B2545] truncate">${item.name}</p>
          <p class="text-xs font-semibold text-slate-500">${item.ownerCampus || item.studentClass}</p>
        </div>
        <div class="pt-1">
          <div class="flex items-center justify-between text-xs mb-1">
            <strong class="text-[#0097B2]">${votes} suara</strong>
            <span class="font-bold text-slate-500">${pct}%</span>
          </div>
          <div class="w-full h-1.5 bg-slate-200/70 rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-[#0B2545] to-[#0097B2]" style="width: ${pct}%"></div>
          </div>
        </div>
      </div>
    `;
  }).join("");
};

window.renderAdmin = function() {
  const dash = document.getElementById("admin-dashboard");
  if (!dash || dash.classList.contains("hidden")) return;
  const list = [...getProposals()].sort((a, b) => (b.votes || 0) - (a.votes || 0));
  const votableList = list.filter(p => p.category !== "Keseluruhan Slide");
  const totalVotes = votableList.reduce((sum, i) => sum + (i.votes || 0), 0);
  const leader = votableList[0] ? `${votableList[0].name} (${votableList[0].ownerCampus || votableList[0].studentClass})` : "-";

  document.getElementById("admin-stats").innerHTML = `
    <div class="bg-white border border-slate-200 p-5 rounded-2xl shadow-sm"><p class="text-xs font-bold text-slate-400 uppercase">Total Item Diunggah</p><p class="text-3xl font-extrabold text-[#0B2545] mt-1">${list.length}</p></div>
    <div class="bg-white border border-slate-200 p-5 rounded-2xl shadow-sm"><p class="text-xs font-bold text-slate-400 uppercase">Total Suara Sah Masuk</p><p class="text-3xl font-extrabold text-[#0097B2] mt-1">${totalVotes}</p></div>
    <div class="bg-white border border-slate-200 p-5 rounded-2xl shadow-sm"><p class="text-xs font-bold text-slate-400 uppercase">Suara Tertinggi Sementara</p><p class="text-lg font-extrabold text-amber-600 mt-1 truncate">${leader}</p></div>`;

  renderAdminChart();
  renderCategoryDonutAndPodium();

  document.getElementById("admin-table-body").innerHTML = list.map((item, idx) => {
    const votes = item.votes || 0;
    const owner = item.ownerCampus || item.studentClass || "-";
    const totalSlides = getUnifiedSlides(item).length;
    const isFullDeck = item.category === "Keseluruhan Slide";
    return `
      <tr class="hover:bg-slate-50/80">
        <td class="px-4 py-3.5 font-extrabold text-[#0B2545]">#${idx + 1}</td>
        <td class="px-4 py-3.5">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${isFullDeck ? "bg-amber-50 text-amber-700" : "bg-cyan-50 text-[#0097B2]"}">${item.category}</span>
          <div class="font-bold text-slate-800 mt-0.5">${item.name}</div>
        </td>
        <td class="px-4 py-3.5 text-xs"><div class="font-bold text-slate-700">${owner}</div></td>
        <td class="px-4 py-3.5 text-xs"><span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">${totalSlides} Slide</span></td>
        <td class="px-4 py-3.5">${isFullDeck ? `<span class="text-xs text-slate-400 italic">Presentasi Utuh</span>` : `<span class="font-extrabold text-lg text-[#0097B2]">${votes}</span> <span class="text-xs text-slate-500">suara</span>`}</td>
        <td class="px-4 py-3.5 text-right space-x-2 text-xs font-bold">
          <button type="button" onclick="openDetail('${item.id}', 'presentation')" class="text-[#0B2545] hover:underline">Lihat Slide</button>
          ${!isFullDeck ? `<button type="button" onclick="openDetail('${item.id}', 'voters')" class="text-[#0097B2] hover:underline">Pemilih</button>` : ""}
          <button type="button" onclick="toggleItemVisibility('${item.id}')" class="text-amber-600 hover:underline">${item.visible !== false ? "Sembunyikan" : "Tampilkan"}</button>
          <button type="button" onclick="deleteProposal('${item.id}')" class="text-rose-600 hover:underline">Hapus</button>
        </td>
      </tr>`;
  }).join("");
};

window.toggleItemVisibility = async function(id) {
  const item = proposalsCache.find(p => p.id === id);
  if (!item) return;
  const nextVal = item.visible === false ? true : false;
  if (isFirebaseReady && db) await updateDoc(doc(db, COLLECTION_NAME, id), { visible: nextVal });
  else { item.visible = nextVal; saveFallbackLocal(); renderAdmin(); }
};

window.deleteProposal = async function(id) {
  if (!confirm("Hapus ajuan ini secara permanen?")) return;
  if (isFirebaseReady && db) await deleteDoc(doc(db, COLLECTION_NAME, id));
  else { proposalsCache = proposalsCache.filter(p => p.id !== id); saveFallbackLocal(); renderAdmin(); }
  showToast("Ajuan berhasil dihapus.");
};

window.resetAllVotes = async function() {
  if (!confirm("Reset seluruh suara semua kampus menjadi 0?")) return;
  if (isFirebaseReady && db) {
    const snap = await getDocs(collection(db, COLLECTION_NAME));
    for (const d of snap.docs) await updateDoc(doc(db, COLLECTION_NAME, d.id), { votes: 0, voterLog: [] });
  } else {
    proposalsCache = proposalsCache.map(p => ({ ...p, votes: 0, voterLog: [] }));
    saveFallbackLocal(); renderAdmin();
  }
  showToast("Seluruh perolehan suara telah di-reset.");
};

window.exportReport = function(format) {
  const list = getProposals().filter(p => p.category !== "Keseluruhan Slide");
  let dataStr = "", mime = "";
  if (format === "json") { dataStr = JSON.stringify(list, null, 2); mime = "application/json"; }
  else {
    const rows = [["ID", "Kategori", "Judul Usulan", "Kampus Pengusul", "Suara", "Daftar Kampus Pemilih"]];
    list.forEach(p => {
      const voters = (p.voterLog || []).map(v => v.voterId).join(" | ");
      rows.push([p.id, `"${p.category}"`, `"${p.name}"`, `"${p.ownerCampus || p.studentClass}"`, p.votes || 0, `"${voters}"`]);
    });
    dataStr = rows.map(r => r.join(",")).join("\n");
    mime = "text/csv";
  }
  const blob = new Blob([dataStr], { type: mime });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `rekap-voting-ospek2027-antarkampus.${format}`;
  link.click();
};

function startHeroBgSlider() {
  const track = document.getElementById("hero-bg-track");
  const dots = document.querySelectorAll(".hero-dot");
  if (!track) return;

  const totalSlides = track.children.length;
  let currentIndex = 0;

  setInterval(() => {
    currentIndex = (currentIndex + 1) % totalSlides;
    track.style.transform = `translateX(-${currentIndex * 100}%)`;

    dots.forEach((dot, idx) => {
      if (idx === currentIndex) {
        dot.classList.remove("w-2", "bg-white/50");
        dot.classList.add("w-5", "bg-[#FDE047]");
      } else {
        dot.classList.remove("w-5", "bg-[#FDE047]");
        dot.classList.add("w-2", "bg-white/50");
      }
    });
  }, 4500);
}

function syncCampusDropdowns() {
  const voterSelect = document.getElementById("voter-campus");
  const propSelect = document.getElementById("prop-campus");
  if (!voterSelect || !propSelect) return;

  const currentPropVal = propSelect.value;
  propSelect.innerHTML = `<option value="">-- Pilih Kampus Pengusul --</option>`;

  Array.from(voterSelect.options).forEach(opt => {
    if (!opt.value) return;
    const newOpt = document.createElement("option");
    newOpt.value = opt.value;
    newOpt.textContent = opt.textContent;
    propSelect.appendChild(newOpt);
  });

  if (currentPropVal) propSelect.value = currentPropVal;
}

document.addEventListener("DOMContentLoaded", () => {
  syncCampusDropdowns();
  setupDropZone();
  const savedLockedCampus = localStorage.getItem(LOCKED_CAMPUS_STORAGE_KEY);
  if (savedLockedCampus) {
    applyLockedCampusState(savedLockedCampus);
  }
  initFirebase();
  startHeroBgSlider();
});