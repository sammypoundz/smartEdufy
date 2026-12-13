import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useAuth } from "../contexts/AuthContext";
import { api } from "../utils/api";

// Safe hook access — EdufyProvider may mount outside an AuthProvider in some
// test setups; fail gracefully to "logged out".
function useAuthSafe() {
  try {
    return useAuth();
  } catch {
    return null;
  }
}

export type EdufyScreen =
  | "menu"
  | "tokens"
  | "chat"
  | "result-scanner"
  | "timetable-creator"
  | "lesson-plan"
  | "insights"
  | "reports";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  status?: "loading" | "error";
  task?: ChatTask;
}

export interface ChatTask {
  kind?: string;
  intent?: string;
  status?: string;
  canConfirm?: boolean;
  note?: string;
  actionType?: string;
  actionName?: string;
  action?: unknown;
  preview?: string[];
  actionResult?: {
    summary: string;
    succeeded: number;
    skipped: number;
    errors: string[];
  };
  documentType?: string;
  extractedText?: string;
  allocations?: {
    classSection: string;
    targetArmId?: string;
    subjects: { name: string; periodsPerWeek?: number }[];
    armOptions: { id: string; name: string; className: string }[];
  }[];
  result?: {
    subjectsCreated: number;
    assignmentsCreated: number;
    alreadyAssigned: number;
    allocations: { classSection: string; armName: string; subjects: string[] }[];
  };
}

export interface ChatConversation {
  id: string;
  title: string;
  updatedAt: string;
  createdAt: string;
}

/** A row extracted by the AI Result Scanner (backend /ai-scan/result-sheet). */
export interface EdufyScanRow {
  name: string;
  admissionNumber?: string | null;
  ca1: number | null;
  ca2: number | null;
  ca3: number | null;
  exam: number | null;
  confidence: "high" | "medium" | "low";
}

/** Handoff from a host page (e.g. Results) into the agent's scanner screen. */
export interface ScannerHandoff {
  rosterNames: string[];
  onApply: (rows: EdufyScanRow[]) => void;
  /** Where the scanned marks should land when pushed to the Result Compiler. */
  context?: {
    classId?: string;
    armId?: string;
    subjectId?: string;
    term?: string;
    academicYearId?: string;
    /** What the AI read off the sheet itself — used by the compiler to
     *  resolve/confirm the Subject when no explicit selection exists. */
    detectedSubject?: string;
    detectedClassLabel?: string;
    detectedTerm?: string;
  };
}

/** A completed scan waiting to be pushed into the Result Compiler page. */
export interface PendingScan {
  rows: EdufyScanRow[];
  context?: ScannerHandoff["context"];
}

interface EdufyContextValue {
  open: boolean;
  screen: EdufyScreen;
  history: EdufyScreen[];
  chat: ChatMessage[];
  chatTyping: boolean;
  conversations: ChatConversation[];
  activeConversationId: string | null;
  scannerHandoff: ScannerHandoff | null;
  pendingScan: PendingScan | null;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  go: (screen: EdufyScreen) => void;
  back: () => void;
  resetToMenu: () => void;
  sendChat: (text: string, files?: File[]) => void;
  confirmAction: (
    actionId: string,
    assignments: { classSection: string; armId: string }[],
  ) => Promise<void>;
  newChat: () => void;
  loadConversation: (id: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  /** Open the agent directly on the Result Scanner with a host handoff. */
  openScanner: (handoff: ScannerHandoff) => void;
  /** Queue a completed scan for the Result Compiler page to consume. */
  pushScan: (scan: PendingScan) => void;
  /** Consume (clear) the queued scan — called by the Result Compiler. */
  consumePendingScan: () => void;
}

const EdufyContext = createContext<EdufyContextValue | null>(null);

export function EdufyProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState<EdufyScreen>("menu");
  const [history, setHistory] = useState<EdufyScreen[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hi there! 👋 I'm Edufy AI, your SmartEdufy assistant. I can help scan documents and prepare supported school changes like registering subjects, classes, students and teachers, setting timetables, or saving results. I will always show you a preview and ask you to confirm before anything changes.",
    },
  ]);
  const [chatTyping, setChatTyping] = useState(false);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [scannerHandoff, setScannerHandoff] = useState<ScannerHandoff | null>(null);
  const [pendingScan, setPendingScan] = useState<PendingScan | null>(null);

  // ---------- Auth-gated transient greeting ----------
  // The assistant auto-greets ONLY for logged-in users, and the greeting is
  // transient: it opens briefly then closes itself. If the user opens it
  // manually (button click) it stays open until they close it.
  const auth = useAuthSafe();
  const isLoggedIn = !!auth?.user && !!auth?.token;
  const autoOpenedRef = useRef(false);
  const autoCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Not logged in → make sure the panel is closed and no timers run.
    if (!isLoggedIn) {
      setOpen(false);
      if (autoCloseTimer.current) clearTimeout(autoCloseTimer.current);
      return;
    }
    // Mobile view: never auto-open — the greeting covers the small screen and
    // the button is enough. Desktop keeps the once-per-session greeting.
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      autoOpenedRef.current = true; // consume the once-per-session flag
      return;
    }
    // Logged in → transient greeting once per login session, unless the
    // user has already opened the panel themselves.
    if (autoOpenedRef.current) return;
    autoOpenedRef.current = true;
    const t = setTimeout(() => {
      // Only auto-open if the user hasn't already opened it manually.
      setOpen((prev) => {
        if (prev) return prev; // user already has it open — don't touch it
        // Schedule the auto-close only if it remains untouched.
        autoCloseTimer.current = setTimeout(() => setOpen(false), 6500);
        return true;
      });
    }, 1200);
    return () => clearTimeout(t);
  }, [isLoggedIn]);

  // If the viewport crosses into mobile while the transient greeting is up
  // (rotation, window resize), close it immediately.
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 768 && autoCloseTimer.current) {
        clearTimeout(autoCloseTimer.current);
        autoCloseTimer.current = null;
        setOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const openPanel = useCallback(() => {
    // A manual open cancels any pending auto-close — the panel stays open.
    if (autoCloseTimer.current) {
      clearTimeout(autoCloseTimer.current);
      autoCloseTimer.current = null;
    }
    setOpen(true);
  }, []);

  // Manual open/close controls — any user interaction cancels the transient
  // greeting's auto-close so the panel behaves normally afterwards.
  const closePanel = useCallback(() => setOpen(false), []);
  const togglePanel = useCallback(() => {
    // A manual toggle cancels any pending auto-close — after the user
    // interacts, the panel behaves normally (stays open until they close it).
    if (autoCloseTimer.current) {
      clearTimeout(autoCloseTimer.current);
      autoCloseTimer.current = null;
    }
    setOpen((o) => !o);
  }, []);

  const openScanner = useCallback((handoff: ScannerHandoff) => {
    // Manual open cancels any pending auto-close — the panel stays open.
    if (autoCloseTimer.current) {
      clearTimeout(autoCloseTimer.current);
      autoCloseTimer.current = null;
    }
    setScannerHandoff(handoff);
    setScreen("result-scanner");
    setHistory((h) => [...h, "result-scanner"]);
    setOpen(true);
  }, []);

  const pushScan = useCallback((scan: PendingScan) => {
    setPendingScan(scan);
  }, []);

  const consumePendingScan = useCallback(() => {
    setPendingScan(null);
  }, []);

  const go = useCallback((s: EdufyScreen) => {
    setHistory((h) => [...h, s]);
    setScreen(s);
  }, []);

  const back = useCallback(() => {
    setHistory((h) => {
      const next = h.slice(0, -1);
      setScreen(next[next.length - 1] ?? "menu");
      return next;
    });
  }, []);

  const resetToMenu = useCallback(() => {
    setScreen("menu");
    setHistory([]);
    setScannerHandoff(null);
    setPendingScan(null);
  }, []);

  const sendChat = useCallback((text: string, files: File[] = []) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const userMsg: ChatMessage = {
      id: `u${Date.now()}`,
      role: "user",
      text: trimmed,
    };
    setChat((c) => [...c, userMsg]);
    setChatTyping(true);
    void (async () => {
      try {
        let body: any = {
          message: trimmed,
          conversationId: activeConversationId || undefined,
        };
        if (files.length) {
          const form = new FormData();
          form.append("message", trimmed);
          if (activeConversationId) form.append("conversationId", activeConversationId);
          files.forEach((file) => form.append("attachments", file));
          body = form;
        }
        const response = await api.post("/edufy/chat", body);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Edufy AI request failed.");
        setActiveConversationId(data.conversationId);
        setChat((c) => [
          ...c,
          {
            id: data.actionId || `a${Date.now()}`,
            role: "assistant",
            text: data.reply,
            task: data.task,
          },
        ]);
        const list = await api.get("/edufy/conversations");
        if (list.ok) {
          const payload = await list.json();
          setConversations(payload.conversations || []);
        }
      } catch (error: any) {
        setChat((c) => [
          ...c,
          {
            id: `a${Date.now()}`,
            role: "assistant",
            text: error.message || "Edufy AI is unavailable.",
            status: "error",
          },
        ]);
      } finally {
        setChatTyping(false);
      }
    })();
  }, [activeConversationId]);

  const confirmAction = useCallback(async (
    actionId: string,
    assignments: { classSection: string; armId: string }[],
  ) => {
    if (!activeConversationId) throw new Error("Open the conversation containing this action.");
    const response = await api.post(
      `/edufy/conversations/${activeConversationId}/actions/${actionId}/confirm`,
      { assignments },
    );
    const data = await response.json();
    if (!response.ok) {
      if (data.task) {
        setChat((messages) =>
          messages.map((message) =>
            message.id === actionId
              ? {
                  ...message,
                  text: data.reply || data.error,
                  status: data.task.status === "FAILED" ? "error" : message.status,
                  task: data.task,
                }
              : message,
          ),
        );
      }
      throw new Error(data.error || "Could not complete the requested action.");
    }
    setChat((messages) =>
      messages.map((message) =>
        message.id === actionId
          ? { ...message, text: data.reply, task: data.task }
          : message,
      ),
    );
    const list = await api.get("/edufy/conversations");
    if (list.ok) {
      const payload = await list.json();
      setConversations(payload.conversations || []);
    }
  }, [activeConversationId]);

  const newChat = useCallback(() => {
    setActiveConversationId(null);
    setChat([
      {
        id: "welcome",
        role: "assistant",
        text: "Hi there! I'm Edufy AI, your SmartEdufy assistant. I can prepare supported school changes and show you a preview before anything changes. How can I help you today?",
      },
    ]);
  }, []);

  const loadConversation = useCallback(async (id: string) => {
    const response = await api.get(`/edufy/conversations/${id}/messages`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load conversation.");
    setActiveConversationId(id);
    setChat(
      (data.messages || []).map((message: any) => ({
        id: message.id,
        role: message.role === "assistant" ? "assistant" : "user",
        text: message.content,
        status: message.status === "ERROR" || message.status === "FAILED" ? "error" : undefined,
        task: message.task || undefined,
      })),
    );
  }, []);

  const deleteConversation = useCallback(async (id: string) => {
    await api.del(`/edufy/conversations/${id}`);
    setConversations((items) => items.filter((item) => item.id !== id));
    if (activeConversationId === id) newChat();
  }, [activeConversationId, newChat]);

  useEffect(() => {
    if (!isLoggedIn) {
      setConversations([]);
      return;
    }
    void api.get("/edufy/conversations").then(async (response) => {
      if (!response.ok) return;
      const data = await response.json();
      setConversations(data.conversations || []);
    });
  }, [isLoggedIn]);

  const value = useMemo(
    () => ({
      open,
      screen,
      history,
      chat,
      chatTyping,
      conversations,
      activeConversationId,
      scannerHandoff,
      pendingScan,
      openPanel,
      closePanel,
      togglePanel,
      go,
      back,
      resetToMenu,
      sendChat,
      confirmAction,
      newChat,
      loadConversation,
      deleteConversation,
      openScanner,
      pushScan,
      consumePendingScan,
    }),
    [
      open,
      screen,
      history,
      chat,
      chatTyping,
      conversations,
      activeConversationId,
      scannerHandoff,
      pendingScan,
      openPanel,
      closePanel,
      togglePanel,
      go,
      back,
      resetToMenu,
      sendChat,
      confirmAction,
      newChat,
      loadConversation,
      deleteConversation,
      openScanner,
      pushScan,
      consumePendingScan,
    ],
  );

  return (
    <EdufyContext.Provider value={value}>{children}</EdufyContext.Provider>
  );
}

export function useEdufy() {
  const ctx = useContext(EdufyContext);
  if (!ctx) throw new Error("useEdufy must be used inside <EdufyProvider>");
  return ctx;
}
