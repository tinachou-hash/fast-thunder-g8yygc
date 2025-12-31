import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Book,
  Moon,
  Sun,
  Upload,
  RotateCcw,
  ArrowLeft,
  Clock,
  Calendar,
  Trash2,
  AlertCircle,
  Check,
  Wifi,
  WifiOff,
} from "lucide-react";
import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously, onAuthStateChanged } from "firebase/auth";
import {
  getFirestore,
  doc,
  setDoc,
  onSnapshot,
  collection,
  deleteDoc,
} from "firebase/firestore";

// =================================================================
// 🔴 請填入您的 Firebase 設定
// =================================================================
const firebaseConfig = {
  apiKey: "AIzaSyCYjpcp1_lKZWUW9vKhu0SP4oZV5VASCFw",
  authDomain: "myreader-45641.firebaseapp.com",
  projectId: "myreader-45641",
  storageBucket: "myreader-45641.firebasestorage.app",
  messagingSenderId: "593016661016",
  appId: "1:593016661016:web:979054ee5cdc1c4d16cf6d",
};
// =================================================================

let app, auth, db;
let initError = null;

try {
  if (firebaseConfig.apiKey === "請填入apiKey" || !firebaseConfig.apiKey) {
    throw new Error("MISSING_CONFIG");
  }
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
} catch (e) {
  if (e.message !== "MISSING_CONFIG") console.warn("Firebase Init Error:", e);
  initError = e.message;
}

const appId = "my-reader-app-v1";
const CHARS_PER_PAGE_BASE = 800;

const formatDuration = (ms) => {
  if (!ms) return "0 分";
  const minutes = Math.floor(ms / 1000 / 60);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}時${minutes % 60}分`;
  return `${minutes}分`;
};

const formatDate = (timestamp) => {
  if (!timestamp) return "--/--";
  return new Date(timestamp).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export default function App() {
  const [user, setUser] = useState(null);
  const [syncId, setSyncId] = useState("");
  const [isLoginView, setIsLoginView] = useState(true);
  const [authError, setAuthError] = useState("");
  const [uploading, setUploading] = useState(false);

  const [books, setBooks] = useState([]);
  const [currentBookId, setCurrentBookId] = useState(null);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [settings, setSettings] = useState({
    theme: "sepia",
    fontSize: 18,
    lineHeight: 1.8,
    fontFamily: "Noto Serif TC",
  });
  const [showMenu, setShowMenu] = useState(false);
  const readingSessionStartRef = useRef(null);

  // --- 針對 Safari 的全螢幕優化 ---
  useEffect(() => {
    // 載入樣式
    if (!document.getElementById("tailwind-script")) {
      const script = document.createElement("script");
      script.id = "tailwind-script";
      script.src = "https://cdn.tailwindcss.com";
      document.head.appendChild(script);
    }
    if (!document.getElementById("google-fonts")) {
      const link = document.createElement("link");
      link.id = "google-fonts";
      link.rel = "stylesheet";
      link.href =
        "https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@400;700&display=swap";
      document.head.appendChild(link);
    }

    // 設定 Meta Tags 讓 Safari 變成 App 模式
    const metaTags = [
      { name: "apple-mobile-web-app-capable", content: "yes" },
      {
        name: "apple-mobile-web-app-status-bar-style",
        content: "black-translucent",
      },
      {
        name: "viewport",
        content:
          "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover",
      },
    ];

    metaTags.forEach((tagInfo) => {
      let meta = document.querySelector(`meta[name="${tagInfo.name}"]`);
      if (!meta) {
        meta = document.createElement("meta");
        meta.name = tagInfo.name;
        document.head.appendChild(meta);
      }
      meta.content = tagInfo.content;
    });

    // 防止 iOS Safari 回彈效果 (Rubber-banding)
    document.body.style.overscrollBehavior = "none";
    document.body.style.position = "fixed";
    document.body.style.width = "100%";
    document.body.style.height = "100%";

    return () => {
      document.body.style.overscrollBehavior = "";
      document.body.style.position = "";
    };
  }, []);

  // --- Auth Setup ---
  useEffect(() => {
    if (initError || !auth) return;
    const initAuth = async () => {
      try {
        await signInAnonymously(auth);
      } catch (error) {
        setAuthError("連線失敗：請檢查 Firebase Console 設定。");
      }
    };
    initAuth();
    const unsubscribe = onAuthStateChanged(auth, setUser);
    return () => unsubscribe();
  }, []);

  // --- Sync Logic ---
  useEffect(() => {
    if (!user || !syncId || !db) return;

    const libraryRef = collection(
      db,
      "artifacts",
      appId,
      "public",
      "data",
      "readers",
      syncId,
      "library"
    );
    const unsubLibrary = onSnapshot(
      libraryRef,
      (snapshot) => {
        const cloudBooks = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        cloudBooks.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
        setBooks((prev) => {
          const progressMap = prev.reduce(
            (acc, b) => ({
              ...acc,
              [b.id]: {
                idx: b.lastReadIndex,
                time: b.totalReadingTime,
                ts: b.lastReadTimestamp,
              },
            }),
            {}
          );
          return cloudBooks.map((b) => ({
            ...b,
            lastReadIndex: progressMap[b.id]?.idx || 0,
            totalReadingTime: progressMap[b.id]?.time || 0,
            lastReadTimestamp: progressMap[b.id]?.ts || null,
          }));
        });
      },
      (err) => {
        if (err.code === "permission-denied")
          alert("權限不足，請檢查 Firebase Rules");
      }
    );

    const progressRef = doc(
      db,
      "artifacts",
      appId,
      "public",
      "data",
      "readers",
      syncId,
      "progress",
      "all"
    );
    const unsubProgress = onSnapshot(progressRef, (docSnap) => {
      if (docSnap.exists()) {
        const progressData = docSnap.data();
        if (currentBookId && progressData[currentBookId]) {
          const remoteIndex = Number(progressData[currentBookId].index);
          setCurrentPageIndex((prev) =>
            Math.abs(prev - remoteIndex) > 0 ? remoteIndex : prev
          );
        }
        setBooks((prev) =>
          prev.map((book) => {
            const remote = progressData[book.id];
            return remote
              ? {
                  ...book,
                  lastReadIndex: remote.index || 0,
                  totalReadingTime: remote.readingTime || 0,
                  lastReadTimestamp: remote.timestamp || null,
                }
              : book;
          })
        );
      }
    });
    return () => {
      unsubLibrary();
      unsubProgress();
    };
  }, [user, syncId, currentBookId]);

  const saveProgress = async (bookId, index, addTime = 0) => {
    const now = Date.now();
    setBooks((prev) =>
      prev.map((b) =>
        b.id === bookId
          ? {
              ...b,
              lastReadIndex: index,
              lastReadTimestamp: now,
              totalReadingTime: (b.totalReadingTime || 0) + addTime,
            }
          : b
      )
    );
    if (!user || !syncId || !db) return;
    try {
      const currentBook = books.find((b) => b.id === bookId);
      const newTotal = (currentBook?.totalReadingTime || 0) + addTime;
      await setDoc(
        doc(
          db,
          "artifacts",
          appId,
          "public",
          "data",
          "readers",
          syncId,
          "progress",
          "all"
        ),
        {
          [bookId]: { index, timestamp: now, readingTime: newTotal },
        },
        { merge: true }
      );
    } catch (e) {
      console.error("Save failed", e);
    }
  };

  // --- Handlers ---
  const handleLogin = (e) => {
    e.preventDefault();
    if (!syncId.trim()) {
      alert("請輸入代碼！");
      return;
    }
    const cleanId = syncId.trim().replace(/[.\/#$\[\]]/g, "_");
    setSyncId(cleanId);
    localStorage.setItem("sync_id", cleanId);
    setIsLoginView(false);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 950000) {
      alert("檔案過大 (>1MB)");
      e.target.value = null;
      return;
    }
    if (!user) {
      alert("尚未連線");
      e.target.value = null;
      return;
    }
    setUploading(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const bookId =
        file.name.replace(/[.\/#$\[\]]/g, "_") +
        "_" +
        Date.now().toString().slice(-4);
      try {
        await setDoc(
          doc(
            db,
            "artifacts",
            appId,
            "public",
            "data",
            "readers",
            syncId,
            "library",
            bookId
          ),
          {
            title: file.name.replace(".txt", ""),
            content: event.target.result,
            addedAt: Date.now(),
          }
        );
        setUploading(false);
      } catch (err) {
        alert("上傳失敗");
        setUploading(false);
      }
      if (e.target) e.target.value = null;
    };
    reader.readAsText(file, "UTF-8");
  };

  const handleDeleteBook = async (e, id) => {
    e.stopPropagation();
    if (window.confirm("確定刪除？")) {
      try {
        await deleteDoc(
          doc(
            db,
            "artifacts",
            appId,
            "public",
            "data",
            "readers",
            syncId,
            "library",
            id
          )
        );
      } catch (err) {
        alert("刪除失敗");
      }
    }
  };

  const openBook = (id) => {
    const book = books.find((b) => b.id === id);
    setCurrentPageIndex(book ? book.lastReadIndex || 0 : 0);
    setCurrentBookId(id);
    setShowMenu(false);
  };

  const closeBook = () => {
    if (readingSessionStartRef.current) {
      const now = Date.now();
      const duration = now - readingSessionStartRef.current;
      saveProgress(currentBookId, currentPageIndex, duration);
      readingSessionStartRef.current = null;
    }
    setCurrentBookId(null);
    setShowMenu(false);
  };

  // --- Reader Logic ---
  const currentBook = useMemo(
    () => books.find((b) => b.id === currentBookId),
    [books, currentBookId]
  );
  const charsPerPage = useMemo(
    () => Math.floor(CHARS_PER_PAGE_BASE * (18 / settings.fontSize)),
    [settings.fontSize]
  );
  const totalPages = useMemo(
    () =>
      currentBook ? Math.ceil(currentBook.content.length / charsPerPage) : 0,
    [currentBook, charsPerPage]
  );
  const currentPageContent = useMemo(
    () =>
      currentBook
        ? String(
            currentBook.content.slice(
              currentPageIndex * charsPerPage,
              (currentPageIndex + 1) * charsPerPage
            )
          )
        : "",
    [currentBook, currentPageIndex, charsPerPage]
  );
  const handlePage = (dir) => {
    let newIndex = currentPageIndex + dir;
    if (newIndex >= 0 && newIndex < totalPages) {
      let duration = 0;
      if (readingSessionStartRef.current) {
        const now = Date.now();
        duration = now - readingSessionStartRef.current;
        readingSessionStartRef.current = now;
      }
      setCurrentPageIndex(newIndex);
      saveProgress(currentBookId, newIndex, duration);
    }
  };

  useEffect(() => {
    if (currentBookId) readingSessionStartRef.current = Date.now();
    else readingSessionStartRef.current = null;
  }, [currentBookId]);

  useEffect(() => {
    const saved = localStorage.getItem("reader_settings");
    if (saved) setSettings((prev) => ({ ...prev, ...JSON.parse(saved) }));
    const savedId = localStorage.getItem("sync_id");
    if (savedId) setSyncId(savedId);
  }, []);
  useEffect(
    () => localStorage.setItem("reader_settings", JSON.stringify(settings)),
    [settings]
  );

  // ================= RENDER =================
  if (initError === "MISSING_CONFIG")
    return (
      <div className="p-6 text-center text-red-500">請設定 Firebase Config</div>
    );

  if (isLoginView) {
    return (
      <div className="h-full w-full bg-stone-100 flex items-center justify-center p-4 font-sans text-stone-800 absolute top-0 left-0">
        <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full relative">
          <div className="flex justify-center mb-4">
            <Book size={48} className="text-stone-700" />
          </div>
          <h1 className="text-2xl font-bold text-center mb-2">雲端書房</h1>
          <form onSubmit={handleLogin} className="space-y-4">
            <input
              type="text"
              value={syncId}
              onChange={(e) => setSyncId(e.target.value)}
              placeholder="輸入房間密碼"
              className="w-full p-3 border border-stone-300 rounded-lg outline-none"
            />
            <button
              type="submit"
              className="w-full bg-stone-800 text-white py-3 rounded-lg font-bold"
            >
              進入書房
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!currentBookId) {
    return (
      <div className="h-full w-full bg-stone-50 p-6 font-sans absolute top-0 left-0 overflow-y-auto">
        <header className="flex justify-between items-center mb-8 pt-4 safe-top">
          <h1 className="text-xl font-bold text-stone-800 flex items-center gap-2">
            <Book size={24} /> 雲端書櫃
          </h1>
          <div className="flex items-center gap-3">
            <div
              className={`text-xs px-2 py-1 rounded flex items-center gap-1 ${
                user ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
              }`}
            >
              {user ? <Wifi size={12} /> : <WifiOff size={12} />}
            </div>
            <button
              onClick={() => {
                localStorage.removeItem("sync_id");
                setIsLoginView(true);
              }}
              className="text-xs bg-stone-200 px-3 py-1 rounded-full text-stone-600 flex items-center gap-1"
            >
              <RotateCcw size={12} /> {syncId}
            </button>
          </div>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-20">
          {books.map((book) => {
            const estimatedPages =
              Math.ceil(
                book.content.length /
                  (CHARS_PER_PAGE_BASE * (18 / settings.fontSize))
              ) || 1;
            const percent = Math.min(
              100,
              Math.round(
                (((book.lastReadIndex || 0) + 1) / estimatedPages) * 100
              )
            );
            return (
              <div
                key={book.id}
                onClick={() => openBook(book.id)}
                className="bg-white p-6 rounded-xl shadow-sm border border-stone-200 cursor-pointer relative group hover:shadow-md transition"
              >
                <button
                  onClick={(e) => handleDeleteBook(e, book.id)}
                  className="absolute top-4 right-4 p-2 text-stone-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition"
                >
                  <Trash2 size={16} />
                </button>
                <h3 className="font-bold text-xl text-stone-800 mb-3 line-clamp-2">
                  {book.title}
                </h3>
                <div className="space-y-2 mb-4">
                  <div className="flex items-center gap-2 text-xs text-stone-500">
                    <Clock size={14} />
                    <span>已讀: {formatDuration(book.totalReadingTime)}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-stone-400">
                    <Calendar size={14} />
                    <span>上次: {formatDate(book.lastReadTimestamp)}</span>
                  </div>
                </div>
                <div className="w-full bg-stone-100 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-stone-600 h-full rounded-full transition-all duration-500"
                    style={{ width: `${percent}%` }}
                  ></div>
                </div>
              </div>
            );
          })}

          <label
            className={`bg-stone-200 border-2 border-dashed border-stone-300 p-6 rounded-xl flex flex-col items-center justify-center cursor-pointer hover:bg-stone-300 transition h-full min-h-[200px] ${
              uploading ? "opacity-50 pointer-events-none" : ""
            }`}
          >
            <Upload
              size={32}
              className={`text-stone-500 mb-2 ${
                uploading ? "animate-bounce" : ""
              }`}
            />
            <span className="font-bold text-stone-600">
              {uploading ? "正在上傳..." : "上傳 TXT"}
            </span>
            <input
              type="file"
              accept=".txt"
              onClick={(e) => {
                e.target.value = null;
              }}
              onChange={handleFileUpload}
              className="hidden"
              disabled={uploading}
            />
          </label>
        </div>
      </div>
    );
  }

  const colors =
    settings.theme === "dark"
      ? "bg-gray-900 text-gray-300"
      : settings.theme === "light"
      ? "bg-white text-gray-900"
      : "bg-[#f4ecd8] text-[#5b4636]";
  return (
    <div
      className={`h-full w-full fixed top-0 left-0 overflow-hidden flex flex-col ${colors} transition-colors duration-300 safe-area-inset`}
    >
      <div className="absolute inset-0 z-10 flex">
        <div
          className="w-1/4 h-full"
          onClick={() => !showMenu && handlePage(-1)}
        ></div>
        <div
          className="w-2/4 h-full"
          onClick={() => setShowMenu(!showMenu)}
        ></div>
        <div
          className="w-1/4 h-full"
          onClick={() => !showMenu && handlePage(1)}
        ></div>
      </div>
      <div className="flex-1 px-6 py-8 flex items-center justify-center select-none overflow-hidden mt-8 mb-6">
        <div
          style={{
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            fontFamily:
              settings.fontFamily === "serif"
                ? '"Noto Serif TC", serif'
                : '"Noto Sans TC", sans-serif',
            textAlign: "justify",
            whiteSpace: "pre-wrap",
            maxWidth: "800px",
            width: "100%",
            height: "100%",
            overflow: "hidden",
          }}
        >
          {currentPageContent}
        </div>
      </div>
      <div className="absolute bottom-2 w-full text-center text-xs opacity-50 px-4 pointer-events-none pb-4 safe-bottom">
        {currentBook.title} - {currentPageIndex + 1} / {totalPages}
      </div>
      {showMenu && (
        <>
          <div className="absolute top-0 w-full bg-black/80 text-white z-50 p-4 pt-10">
            <div className="max-w-4xl mx-auto flex items-center gap-4">
              <button
                onClick={closeBook}
                className="flex items-center gap-2 px-3 py-2 rounded active:bg-white/10"
              >
                <ArrowLeft size={20} />
                回書櫃
              </button>
              <span className="truncate opacity-80 flex-1">
                {currentBook.title}
              </span>
            </div>
          </div>
          <div className="absolute bottom-0 w-full bg-black/90 text-white z-50 p-6 pb-10 space-y-6">
            <div className="flex bg-gray-800 rounded-lg p-1">
              {["light", "sepia", "dark"].map((t) => (
                <button
                  key={t}
                  onClick={() => setSettings({ ...settings, theme: t })}
                  className={`flex-1 py-3 rounded capitalize text-sm font-medium ${
                    settings.theme === t
                      ? "bg-gray-600 text-white"
                      : "text-gray-400"
                  }`}
                >
                  {t === "sepia" ? "護眼" : t === "dark" ? "夜間" : "明亮"}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-6">
              <input
                type="range"
                min="14"
                max="32"
                value={settings.fontSize}
                onChange={(e) =>
                  setSettings({ ...settings, fontSize: Number(e.target.value) })
                }
                className="w-full"
              />
              <input
                type="range"
                min="1.2"
                max="2.5"
                step="0.1"
                value={settings.lineHeight}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    lineHeight: Number(e.target.value),
                  })
                }
                className="w-full"
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
