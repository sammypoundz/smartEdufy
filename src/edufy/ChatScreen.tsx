import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  PaperAirplaneIcon,
  ArrowPathIcon,
  ExclamationTriangleIcon,
  PlusIcon,
  PaperClipIcon,
  TrashIcon,
} from "@heroicons/react/24/solid";
import { useEdufy, type ChatTask } from "./EdufyContext";

const QUICK_PROMPTS = [
  "What can Edufy AI do?",
  "Help me build a timetable",
  "How do I scan result sheets?",
];

function renderInlineMarkdown(text: string): ReactNode {
  const parts = text.split(
    /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_|<br\s*\/?>)/gi,
  );
  return parts.map((part, index) => {
    if (/^<br\s*\/?>$/i.test(part)) return <br key={index} />;
    if ((part.startsWith("**") && part.endsWith("**")) || (part.startsWith("__") && part.endsWith("__"))) {
      return <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={index} className="rounded bg-gray-200/70 px-1 py-0.5 font-mono text-[0.9em] dark:bg-gray-900/70">
          {part.slice(1, -1)}
        </code>
      );
    }
    if ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_"))) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    return <span key={index}>{part}</span>;
  });
}

function splitMarkdownTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function isMarkdownTableAt(lines: string[], index: number) {
  if (index + 1 >= lines.length || !lines[index].includes("|")) return false;
  const separators = splitMarkdownTableRow(lines[index + 1]);
  return (
    separators.length > 1 &&
    separators.every((cell) => /^:?-{3,}:?$/.test(cell))
  );
}

function isMarkdownBlockStart(lines: string[], index: number) {
  const line = lines[index];
  return (
    /^#{1,6}\s/.test(line) ||
    /^\s*([-*+]\s+|\d+[.)]\s+)/.test(line) ||
    /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
    isMarkdownTableAt(lines, index)
  );
}

function renderMarkdownText(text: string): ReactNode {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index++;
      continue;
    }

    if (isMarkdownTableAt(lines, index)) {
      const headers = splitMarkdownTableRow(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
        rows.push(splitMarkdownTableRow(lines[index]));
        index++;
      }
      blocks.push(
        <div key={`table-${index}`} className="my-2 overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-600 dark:bg-gray-800">
          <table className="w-full min-w-[32rem] border-collapse text-left text-[11px]">
            <thead className="bg-blue-50 text-gray-700 dark:bg-gray-700 dark:text-gray-100">
              <tr>
                {headers.map((header, cellIndex) => (
                  <th key={cellIndex} className="border-b border-gray-200 px-3 py-2 font-semibold dark:border-gray-600">
                    {renderInlineMarkdown(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="odd:bg-white even:bg-gray-50 dark:odd:bg-gray-800 dark:even:bg-gray-700/40">
                  {headers.map((_, cellIndex) => (
                    <td key={cellIndex} className="border-t border-gray-100 px-3 py-2 align-top dark:border-gray-700">
                      {renderInlineMarkdown(row[cellIndex] || "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const className =
        level <= 2
          ? "mt-3 text-sm font-bold text-gray-900 dark:text-gray-100"
          : "mt-2 text-xs font-bold text-gray-900 dark:text-gray-100";
      blocks.push(
        <h3 key={`heading-${index}`} className={className}>
          {renderInlineMarkdown(heading[2])}
        </h3>,
      );
      index++;
      continue;
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push(<hr key={`rule-${index}`} className="my-2 border-gray-300 dark:border-gray-600" />);
      index++;
      continue;
    }

    const unorderedItem = line.match(/^\s*[-*+]\s+(.*)$/);
    const orderedItem = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (unorderedItem || orderedItem) {
      const ordered = !!orderedItem;
      const items: string[] = [];
      while (index < lines.length) {
        const match = ordered
          ? lines[index].match(/^\s*\d+[.)]\s+(.*)$/)
          : lines[index].match(/^\s*[-*+]\s+(.*)$/);
        if (!match) break;
        items.push(match[1]);
        index++;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={`list-${index}`} className={`my-1 space-y-0.5 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInlineMarkdown(item)}</li>
          ))}
        </List>,
      );
      continue;
    }

    const paragraph = [line.trim()];
    index++;
    while (index < lines.length && lines[index].trim() && !isMarkdownBlockStart(lines, index)) {
      paragraph.push(lines[index].trim());
      index++;
    }
    blocks.push(
      <p key={`paragraph-${index}`} className="my-1">
        {renderInlineMarkdown(paragraph.join(" "))}
      </p>,
    );
  }

  return <div className="space-y-1">{blocks}</div>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function renderAssistantText(text: string): ReactNode {
  let value: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return renderMarkdownText(text);
    value = parsed;
  } catch {
    return renderMarkdownText(text);
  }

  const dataToRegister = isRecord(value.data_to_register) ? value.data_to_register : null;
  const rawAllocations = Array.isArray(value.class_subject_allocations)
    ? value.class_subject_allocations
    : Array.isArray(dataToRegister?.allocations)
      ? dataToRegister.allocations
      : null;
  const allocations = rawAllocations?.filter(isRecord) || null;
  if (allocations) {
    return (
      <div className="space-y-2 rounded-lg border border-blue-100 bg-white p-3 dark:border-blue-500/30 dark:bg-gray-800">
        {typeof value.message === "string" && <p>{renderMarkdownText(value.message)}</p>}
        <p className="text-[10px] font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">
          {value.status === "pending_confirmation" ? "Proposed subject assignments" : "Extracted class subjects"}
        </p>
        <div className="max-h-64 space-y-2 overflow-auto">
          {allocations.map((section, index) => {
            const sectionName =
              typeof section.class_section === "string"
                ? section.class_section
                : typeof section.class_name === "string"
                  ? section.class_name
                  : "Class";
            const subjects = Array.isArray(section.subjects) ? section.subjects : [];
            return (
              <section key={`${sectionName}-${index}`}>
                <h4 className="mb-1 text-[10px] font-bold">{sectionName}</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[10px]">
                    <thead><tr className="text-gray-500"><th className="pr-3">Subject</th><th>Periods / week</th></tr></thead>
                    <tbody>
                      {subjects.map((subject, subjectIndex) => {
                        const details = isRecord(subject) ? subject : null;
                        const subjectName =
                          typeof subject === "string"
                            ? subject
                            : typeof details?.name === "string"
                              ? details.name
                              : "Subject";
                        const periods =
                          typeof details?.periods_per_week === "number"
                            ? details.periods_per_week
                            : typeof details?.periodsPerWeek === "number"
                              ? details.periodsPerWeek
                              : "—";
                        return (
                          <tr key={`${subjectName}-${subjectIndex}`} className="border-t border-gray-100 dark:border-gray-700">
                            <td className="py-1 pr-3">{subjectName}</td>
                            <td className="py-1">{periods}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  if (typeof value.message === "string") return renderMarkdownText(value.message);
  return (
    <dl className="space-y-1">
      {Object.entries(value).map(([key, item]) => (
        <div key={key}>
          <dt className="font-bold capitalize">{key.replace(/_/g, " ")}</dt>
          <dd>{typeof item === "string" || typeof item === "number" ? String(item) : "See structured details"}</dd>
        </div>
      ))}
    </dl>
  );
}

function SubjectImportCard({
  actionId,
  task,
  onConfirm,
}: {
  actionId: string;
  task: ChatTask;
  onConfirm: (
    actionId: string,
    assignments: { classSection: string; armId: string }[],
  ) => Promise<void>;
}) {
  const allocations = task.allocations || [];
  const [selectedArms, setSelectedArms] = useState<Record<string, string>>(() =>
    Object.fromEntries(allocations.map((item) => [item.classSection, item.targetArmId || ""])),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const ready = allocations.length > 0 && allocations.every((item) => selectedArms[item.classSection]);

  const confirm = async () => {
    setSubmitting(true);
    setError("");
    try {
      await onConfirm(
        actionId,
        allocations.map((item) => ({
          classSection: item.classSection,
          armId: selectedArms[item.classSection],
        })),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The import could not be completed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-2 space-y-3 rounded-xl border border-blue-100 bg-white p-3 text-gray-800 shadow-sm dark:border-blue-500/30 dark:bg-gray-800 dark:text-gray-100">
      {allocations.map((allocation) => (
        <section key={allocation.classSection} className="rounded-lg border border-gray-100 p-2 dark:border-gray-700">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <h4 className="text-[11px] font-bold">{allocation.classSection}</h4>
            {task.status === "PENDING_CONFIRMATION" && (
              <select
                value={selectedArms[allocation.classSection] || ""}
                onChange={(event) =>
                  setSelectedArms((current) => ({
                    ...current,
                    [allocation.classSection]: event.target.value,
                  }))
                }
                aria-label={`Choose a class or arm for ${allocation.classSection}`}
                className="rounded-md border border-gray-200 bg-white px-2 py-1 text-[10px] dark:border-gray-600 dark:bg-gray-900"
              >
                <option value="">Select matching school class/arm</option>
                {allocation.armOptions.map((arm) => (
                  <option key={arm.id} value={arm.id}>{arm.name}</option>
                ))}
              </select>
            )}
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-[10px]">
              <thead className="text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="py-1 pr-3 font-semibold">Subject</th>
                  <th className="py-1 font-semibold">Periods / week</th>
                </tr>
              </thead>
              <tbody>
                {allocation.subjects.map((subject) => (
                  <tr key={subject.name} className="border-t border-gray-100 dark:border-gray-700">
                    <td className="py-1 pr-3">{subject.name}</td>
                    <td className="py-1">{subject.periodsPerWeek ?? "Not specified"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {task.status === "COMPLETED" && task.result && (
        <p className="rounded-lg bg-emerald-50 p-2 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200">
          Added {task.result.subjectsCreated} subjects and assigned {task.result.assignmentsCreated} links; {task.result.alreadyAssigned} were already assigned.
        </p>
      )}
      {task.status === "BLOCKED" && (
        <p className="rounded-lg bg-amber-50 p-2 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          Create at least one class and arm before assigning subjects.
        </p>
      )}
      {task.note && <p className="text-[9px] text-gray-500 dark:text-gray-400">{task.note}</p>}
      {task.status === "PENDING_CONFIRMATION" && task.canConfirm && (
        <button
          onClick={() => void confirm()}
          disabled={!ready || submitting}
          className="w-full rounded-lg bg-blue-600 px-3 py-2 text-[11px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? "Applying assignments…" : "Confirm and register subjects"}
        </button>
      )}
      {task.status === "PENDING_CONFIRMATION" && !task.canConfirm && (
        <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
          You can review this plan, but your account does not have permission to change subjects.
        </p>
      )}
      {error && <p role="alert" className="text-[10px] font-semibold text-red-600">{error}</p>}
    </div>
  );
}

function ActionPreviewCard({
  actionId,
  task,
  onConfirm,
}: {
  actionId: string;
  task: ChatTask;
  onConfirm: (
    actionId: string,
    assignments: { classSection: string; armId: string }[],
  ) => Promise<void>;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const confirm = async () => {
    setSubmitting(true);
    setError("");
    try {
      await onConfirm(actionId, []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The action could not be completed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-2 space-y-2 rounded-xl border border-blue-100 bg-white p-3 text-gray-800 shadow-sm dark:border-blue-500/30 dark:bg-gray-800 dark:text-gray-100">
      <h4 className="text-[11px] font-bold">{task.actionName || "Proposed app action"}</h4>
      {!!task.preview?.length && (
        <ul className="max-h-56 space-y-1 overflow-y-auto rounded-lg bg-gray-50 p-2 text-[10px] dark:bg-gray-900/50">
          {task.preview.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
        </ul>
      )}
      {task.status === "COMPLETED" && task.actionResult && (
        <p className="rounded-lg bg-emerald-50 p-2 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200">
          {task.actionResult.summary}
        </p>
      )}
      {!!task.actionResult?.errors.length && (
        <ul className="space-y-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
          {task.actionResult.errors.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
        </ul>
      )}
      {task.note && <p className="text-[9px] text-gray-500 dark:text-gray-400">{task.note}</p>}
      {task.status === "PENDING_CONFIRMATION" && task.canConfirm && (
        <button
          onClick={() => void confirm()}
          disabled={submitting}
          className="w-full rounded-lg bg-blue-600 px-3 py-2 text-[11px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? "Applying action…" : "Confirm and apply"}
        </button>
      )}
      {task.status === "PENDING_CONFIRMATION" && !task.canConfirm && (
        <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
          You can review this proposal, but your account does not have permission to apply it.
        </p>
      )}
      {error && <p role="alert" className="text-[10px] font-semibold text-red-600">{error}</p>}
    </div>
  );
}

export default function ChatScreen() {
  const {
    chat,
    chatTyping,
    sendChat,
    back,
    conversations,
    activeConversationId,
    newChat,
    loadConversation,
    deleteConversation,
    confirmAction,
  } = useEdufy();
  const [input, setInput] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [chat, chatTyping]);

  const submit = () => {
    if (!input.trim() && attachments.length === 0) {
      setSendError("Type a message or attach a file.");
      return;
    }
    if (input.trim().length > 6000) {
      setSendError("Message too long (max 6000 characters).");
      return;
    }
    setSendError(null);
    sendChat(input.trim() || "Please analyze the attached document.", attachments);
    setInput("");
    setAttachments([]);
  };

  return (
    <div className="flex h-full">
      <aside className="hidden w-44 shrink-0 border-r border-gray-100 p-2 dark:border-gray-700/70 md:block">
        <button
          onClick={newChat}
          className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-2 py-2 text-[11px] font-bold text-white"
        >
          <PlusIcon className="h-3.5 w-3.5" /> New chat
        </button>
        <div className="space-y-1 overflow-y-auto">
          {conversations.map((conversation) => (
            <div
              key={conversation.id}
              className={`group flex items-center rounded-lg ${
                activeConversationId === conversation.id
                  ? "bg-blue-50 dark:bg-blue-500/15"
                  : "hover:bg-gray-50 dark:hover:bg-gray-700/40"
              }`}
            >
              <button
                onClick={() => void loadConversation(conversation.id).catch((error) => setSendError(error.message))}
                className="min-w-0 flex-1 truncate px-2 py-2 text-left text-[10px] font-semibold text-gray-700 dark:text-gray-300"
              >
                {conversation.title}
              </button>
              <button
                onClick={() => void deleteConversation(conversation.id)}
                aria-label="Delete conversation"
                className="mr-1 hidden p-1 text-gray-400 group-hover:block"
              >
                <TrashIcon className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-gray-100 px-4 pb-3 pt-14 md:pt-3 dark:border-gray-700/70">
        <button
          onClick={back}
          aria-label="Back to Edufy AI menu"
          className="rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700/60 dark:hover:text-gray-200"
        >
          <svg
            className="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth={2}
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M15.75 19.5L8.25 12l7.5-7.5"
            />
          </svg>
        </button>
        <div>
          <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">Ask Edufy AI</h3>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            SmartEdufy conversational assistant
          </p>
        </div>
        <button
          onClick={newChat}
          aria-label="New chat"
          className="ml-auto rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 md:hidden dark:hover:bg-gray-700/60"
        >
          <PlusIcon className="h-5 w-5" />
        </button>
      </div>

      {/* messages */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto p-4"
        role="log"
        aria-live="polite"
      >
        {chat.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`${
                m.task?.kind === "SUBJECT_IMPORT" || m.task?.kind === "APP_ACTION" ? "max-w-[96%]" : "max-w-[85%]"
              } whitespace-pre-wrap rounded-2xl px-3 py-2 text-[12px] leading-relaxed shadow-sm ${
                m.role === "user"
                  ? "rounded-br-sm bg-blue-600 text-white"
                  : m.status === "error"
                    ? "rounded-bl-sm bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300"
                    : "rounded-bl-sm bg-gray-100 text-gray-800 dark:bg-gray-700/70 dark:text-gray-200"
              }`}
            >
              {m.status === "error" && (
                <ExclamationTriangleIcon className="mb-1 h-4 w-4 text-red-500" />
              )}
              {m.role === "assistant" && m.task?.kind === "DOCUMENT_EXTRACTION" ? (
                <div className="rounded-xl border border-blue-100 bg-white p-3 dark:border-blue-500/30 dark:bg-gray-800">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                    {m.task.documentType || "Document extraction"}
                  </p>
                  <div className="text-[11px] leading-relaxed">
                    {renderMarkdownText(m.task.extractedText || m.text)}
                  </div>
                </div>
              ) : (
                m.role === "assistant" ? renderAssistantText(m.text) : m.text
              )}
              {m.role === "assistant" && m.task?.kind === "SUBJECT_IMPORT" && (
                <SubjectImportCard actionId={m.id} task={m.task} onConfirm={confirmAction} />
              )}
              {m.role === "assistant" && m.task?.kind === "APP_ACTION" && (
                <ActionPreviewCard actionId={m.id} task={m.task} onConfirm={confirmAction} />
              )}
            </div>
          </div>
        ))}
        {chatTyping && (
          <div className="flex justify-start">
            <div
              className="flex items-center gap-1.5 rounded-2xl rounded-bl-sm bg-gray-100 px-3 py-2 dark:bg-gray-700/70"
              aria-label="Edufy AI is typing"
            >
              <ArrowPathIcon className="h-3.5 w-3.5 animate-spin text-blue-500" />
              <span className="flex gap-1">
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-400 dark:bg-gray-500 [animation-delay:0ms]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-400 dark:bg-gray-500 [animation-delay:150ms]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-400 dark:bg-gray-500 [animation-delay:300ms]" />
              </span>
            </div>
          </div>
        )}
      </div>

      {/* quick prompts (empty-ish state helper) */}
      {chat.length <= 1 && (
        <div className="flex flex-wrap gap-1.5 px-4 pb-2">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              onClick={() => sendChat(q)}
              className="rounded-full bg-blue-50 px-3 py-1.5 text-[10px] font-semibold text-blue-700 transition hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {sendError && (
        <p
          className="px-4 pb-1 text-[10px] font-semibold text-red-600"
          role="alert"
        >
          {sendError}
        </p>
      )}

      {/* composer */}
      <div
        className={`border-t border-gray-100 p-3 dark:border-gray-700/70 ${
          dragActive ? "bg-blue-50 dark:bg-blue-500/10" : ""
        }`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragActive(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragActive(false);
          setAttachments(Array.from(event.dataTransfer.files).slice(0, 5));
        }}
      >
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((file, index) => (
              <span key={`${file.name}-${index}`} className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2 py-1 text-[9px] text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                {file.name}
                <button
                  onClick={() => setAttachments((items) => items.filter((_, i) => i !== index))}
                  aria-label={`Remove ${file.name}`}
                >
                  <TrashIcon className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.csv"
            className="hidden"
            onChange={(event) => setAttachments(Array.from(event.target.files || []).slice(0, 5))}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach files"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gray-200 text-gray-500 hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-700"
          >
            <PaperClipIcon className="h-4 w-4" />
          </button>
          <textarea
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (sendError) setSendError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ask Edufy AI anything…"
            aria-label="Message Edufy AI"
            rows={3}
            maxLength={6000}
            className="min-h-20 max-h-40 min-w-0 flex-1 resize-y rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs text-gray-800 placeholder:text-gray-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500 dark:focus:bg-gray-800"
          />
          <button
            onClick={submit}
            aria-label="Send message"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transition hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50"
            disabled={chatTyping}
          >
            <PaperAirplaneIcon className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-center text-[9px] text-gray-400 dark:text-gray-500">
          Enter to send · Shift+Enter for a new line. Attachments are processed securely within your school workspace.
        </p>
      </div>
      </div>
    </div>
  );
}
