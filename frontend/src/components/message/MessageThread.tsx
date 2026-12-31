import { memo, useCallback, useMemo, useRef, useState } from "react";
import { Pencil, Loader2, User as UserIcon, Zap } from "lucide-react";
import { usePendingInboxActions } from "@/hooks/usePendingInbox";
import { z } from 'zod'
import {
  assistantText,
  formatOpenCodeModelRef,
} from "@opencode-manager/shared/opencode";
import type {
  PromptAgentAttachment,
  PromptFileAttachment,
  PromptSkillAttachment,
  SessionInboxInfo,
  SessionInboxUser,
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageCompaction,
  SessionMessageInfo,
  SessionMessageShell,
} from '@opencode-manager/shared/opencode'
import { TextPart } from "./TextPart";
import { t, msg } from "@/i18n/translate";
import { intlLocale } from "@/i18n/format";
import { MessagePart } from './MessagePart'
import { MessageError } from './MessageError'
import { RetryPart } from './RetryPart'
import { StepFileChanges } from './StepFileChanges'
import { UserMessageActionButtons } from './UserMessageActionButtons'
import { EditableUserMessage, ClickableUserMessage } from './EditableUserMessage'
import { useSettings } from '@/hooks/useSettings'
import { useCancelInboxItem, useSteerInboxItem } from '@/hooks/useOpenCode'
import { CopyButton } from '@/components/ui/copy-button'
import { readJsonArray, readJsonString } from '@/components/jsonValue'
import { InlineImage } from '@/components/ui/inline-image'
import { backgroundShellID, collectBackgroundParts, type ShellNoticeOutcome } from '@/lib/backgroundWork'
import { readShowArtifactCall } from '@/lib/artifactTool'
import { DEFAULT_TRANSCRIPT_VERBOSITY } from '@opencode-manager/shared/schemas'
import type { WalkthroughSource } from '@opencode-manager/shared/schemas'
import {
  activityFailureCount,
  activityLabel,
  buildTranscriptLayouts,
  explorationFailureCount,
  explorationLabel,
  isExplorationComplete,
  isStandaloneSubAgentMessage,
  isSubagentTool,
  type AssistantLayout,
  type TranscriptLayoutOptions,
} from '@/lib/explorationGroups'
import { TranscriptGroup } from './TranscriptGroup'
import { hasToolRenderableImages } from './ToolContentFiles'
import { ShellPreview, ToolDetails, useToolDetailsState } from './ToolDetails'
import { cn, formatDuration } from '@/lib/utils'
import { getAgentStyleVars } from '@/lib/agent-colors'

function getMessageText(message: SessionMessageInfo): string {
  switch (message.type) {
    case "user":
      return message.text;
    case "assistant":
      return assistantText(message.content).trim();
    case "synthetic":
    case "system":
    case "skill":
      return message.text;
    case "shell":
      return message.command;
    default:
      return "";
  }
}

function isArtifactTool(
  part: SessionMessageAssistant["content"][number],
): part is SessionMessageAssistantTool {
  return part.type === "tool" && readShowArtifactCall(part) !== undefined;
}

function hasRenderableContent(
  message: SessionMessageInfo,
  simpleChatMode: boolean,
  showReasoning: boolean,
): boolean {
  switch (message.type) {
    case "user":
      return message.text.trim().length > 0 || (message.files?.length ?? 0) > 0;
    case "assistant":
      if (!simpleChatMode && (message.snapshot?.files?.length ?? 0) > 0)
        return true;
      return message.content.some((part) => {
        if (part.type === 'text') return part.text.trim().length > 0
        if (part.type === 'reasoning') return !simpleChatMode && showReasoning && part.text.trim().length > 0
        if (part.type === 'tool') {
          return !simpleChatMode || isSubagentTool(part) || isArtifactTool(part) || hasToolRenderableImages(part)
        }
        return false
      })
    case 'synthetic':
    case 'system': {
      const notice = sessionNoticeContent(message)
      return notice.completion !== undefined || notice.text.trim().length > 0
    }
    case "shell":
    case "skill":
    case "compaction":
    case "agent-switched":
    case "model-switched":
    case "location-switched":
      return true;
    default:
      return false;
  }
}

function findLastUserMessageId(messages: SessionMessageInfo[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.type === "user") return message.id;
  }
  return undefined;
}

function attachmentLabel(attachment: PromptFileAttachment): string {
  if (attachment.name) return attachment.name;
  if (attachment.source.type === "uri") {
    const segments = attachment.source.uri.split("/");
    return segments[segments.length - 1] || attachment.source.uri;
  }
  return t("File");
}

interface UserAttachmentsProps {
  files?: PromptFileAttachment[];
  agents?: PromptAgentAttachment[];
  skills?: PromptSkillAttachment[];
}

function UserAttachments({
  files: attachedFiles,
  agents: attachedAgents,
  skills: attachedSkills,
}: UserAttachmentsProps) {
  const files = attachedFiles ?? [];
  const agents = attachedAgents ?? [];
  const skills = attachedSkills ?? [];

  if (files.length === 0 && agents.length === 0 && skills.length === 0)
    return null;

  return (
    <div className="flex flex-wrap items-center gap-1 mt-1">
      {files.map((file, index) =>
        file.mime.startsWith("image/") ? (
          <InlineImage
            key={`file-${index}`}
            src={`data:${file.mime};base64,${file.data}`}
            alt={attachmentLabel(file)}
            className="max-h-40"
          />
        ) : (
          <span
            key={`file-${index}`}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-muted border border-border text-sm text-foreground"
          >
            <span className="text-primary">@</span>
            <span className="font-medium">{attachmentLabel(file)}</span>
          </span>
        ),
      )}
      {agents.map((agent, index) => (
        <span
          key={`agent-${index}`}
          className="inline-flex items-center px-2 py-1 rounded bg-primary/10 border border-primary/30 text-xs text-primary"
        >
          {t("agent: {name}", { name: agent.name })}
        </span>
      ))}
      {skills.map((skill, index) => (
        <span
          key={`skill-${index}`}
          className="inline-flex items-center px-2 py-1 rounded bg-info/10 border border-info/30 text-xs text-info"
        >
          {t("skill: {name}", { name: skill.name })}
        </span>
      ))}
    </div>
  );
}

function MessageDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 my-2 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      <span className="shrink-0">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

type SessionNoticeMessage = Extract<
  SessionMessageInfo,
  { type: "synthetic" | "system" }
>;

const shellNoticeOutcomeSchema = z.enum(['completed', 'failed'])

interface SessionNoticeContent {
  text: string;
  completion?: {
    heading: string;
    state?: string;
    childID?: string;
  };
}

function noticeMetadataString(message: SessionNoticeMessage, key: string): string | undefined {
  return readJsonString(message.metadata?.[key])
}

function instructionsNotice(message: SessionNoticeMessage): string {
  const sources = (readJsonArray(message.metadata?.instructionSources) ?? []).flatMap((value) => {
    const source = readJsonString(value)
    return source === undefined ? [] : [source]
  })
  return sources.length > 0
    ? t("Instructions updated: {sources}", { sources: sources.join(", ") })
    : t("Instructions updated");
}

function sessionNoticeContent(
  message: SessionNoticeMessage,
): SessionNoticeContent {
  const source = noticeMetadataString(message, "source");
  const text =
    message.type === "system"
      ? instructionsNotice(message)
      : (message.description ??
        (source === "shell" || source === "subagent" ? "" : message.text));
  if (source !== "shell" && source !== "subagent") return { text };

  const state = noticeMetadataString(message, "state");
  const agent = noticeMetadataString(message, "agent");
  const actor =
    source === "shell"
      ? t("Shell")
      : agent
        ? agent.charAt(0).toUpperCase() + agent.slice(1)
        : t("Subagent");
  const outcome =
    state === "error"
      ? t("{actor} failed", { actor })
      : state === "completed" || state === undefined
        ? t("{actor} finished", { actor })
        : state === "cancelled"
          ? t("{actor} cancelled", { actor })
          : `${actor} ${state}`;
  return {
    text: source === "shell" ? text.replace(/\s+/g, " ").trim() : text,
    completion: {
      heading: `${state === "completed" ? "↳" : "!"} ${outcome}`,
      state,
      childID:
        source === "subagent"
          ? noticeMetadataString(message, "childID")
          : undefined,
    },
  };
}

function SessionNotice({
  message,
  onChildSessionClick,
}: {
  message: SessionNoticeMessage;
  onChildSessionClick?: (sessionId: string) => void;
}) {
  const { text, completion } = sessionNoticeContent(message);

  if (!completion) {
    return (
      <div className="my-2 px-3 py-1 text-xs text-muted-foreground truncate">
        ◈ {text}
      </div>
    );
  }

  const tone =
    completion.state === "error"
      ? "text-destructive"
      : completion.state === "cancelled"
        ? "text-warning"
        : "text-info";
  const content = (
    <>
      <span className={tone}>{completion.heading}</span>
      {text && <span className="text-muted-foreground"> · {text}</span>}
    </>
  );
  const childID = completion.childID;

  if (childID && onChildSessionClick) {
    return (
      <button
        type="button"
        onClick={() => onChildSessionClick(childID)}
        aria-live="polite"
        className="my-2 block w-full px-3 py-1 text-left text-xs truncate hover:underline"
      >
        {content}
      </button>
    );
  }

  return (
    <div aria-live="polite" className="my-2 px-3 py-1 text-xs truncate">
      {content}
    </div>
  );
}

const SHELL_STATUS_LABELS: Record<SessionMessageShell["status"], string> = {
  running: msg("running"),
  exited: msg("exited"),
  timeout: msg("timed out"),
  killed: msg("killed"),
};

function ShellMessage({ message }: { message: SessionMessageShell }) {
  const [detailsOpen, setDetailsOpen] = useToolDetailsState(false);
  const output = message.output?.output ?? "";
  const statusLabel =
    message.status === "running" || message.exit === undefined
      ? t(SHELL_STATUS_LABELS[message.status])
      : t("{status} (exit {code})", {
          status: t(SHELL_STATUS_LABELS[message.status]),
          code: String(message.exit),
        });

  return (
    <>
      <ShellPreview
        command={message.command}
        output={output}
        onClick={() => setDetailsOpen(!detailsOpen)}
        status={
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">
            {statusLabel}
          </span>
        }
      />
      {output && (
        <ToolDetails
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          title={`$ ${message.command}`}
        >
          <div className="relative">
            <pre className="bg-accent p-2 rounded text-xs overflow-x-auto whitespace-pre-wrap">
              {output}
            </pre>
            <CopyButton
              content={output}
              title={t("Copy output")}
              className="absolute top-1 right-1"
              iconSize="sm"
            />
          </div>
        </ToolDetails>
      )}
    </>
  );
}

function CompactionBanner({ message }: { message: SessionMessageCompaction }) {
  if (message.status === "running") {
    return (
      <div className="flex items-center gap-2 my-2 text-xs text-muted-foreground">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>{t("Compacting session...")}</span>
      </div>
    );
  }

  if (message.status === "failed") {
    return (
      <div className="my-2 border-l-2 border-destructive pl-2 text-xs text-destructive">
        {t("✗ Compaction failed: {error}", { error: message.error.message })}
      </div>
    );
  }

  return (
    <>
      <MessageDivider label={t("Session compacted")} />
      {message.summary && (
        <p className="mt-0.5 text-xs text-muted-foreground whitespace-pre-wrap text-center">
          {message.summary}
        </p>
      )}
    </>
  );
}

function QueuedPromptRow({
  item,
  sessionID,
  isSessionBusy,
  readOnly,
}: {
  item: SessionInboxUser
  sessionID: string
  isSessionBusy: boolean
  readOnly: boolean
}) {
  const steerInboxItem = useSteerInboxItem()
  const cancelInboxItem = useCancelInboxItem()
  const { setDelivery, isPending: isDeliveryPending } = usePendingInboxActions(sessionID)
  const isPending = steerInboxItem.isPending || cancelInboxItem.isPending || isDeliveryPending
  const isQueued = item.delivery === "queue";
  const actionClass =
    "rounded-md px-2 py-0.5 text-xs transition-colors disabled:opacity-50";

  return (
    <div className="py-2">
      <div
        className={cn(
          "border-l-[3px] px-4 py-3",
          isQueued
            ? "border-dashed border-muted-foreground bg-muted/60 text-muted-foreground"
            : "border-info bg-info/10 text-foreground",
        )}
      >
        <ClickableUserMessage
          content={item.payload.text}
          onClick={() => {}}
          isEditable={false}
        />
        <UserAttachments
          files={item.payload.files}
          agents={item.payload.agents}
          skills={item.payload.skills}
        />
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            {new Date(item.time.created).toLocaleTimeString(intlLocale())}
          </span>
          <span
            className={cn(
              "font-mono text-2xs font-semibold tracking-wider",
              isQueued ? "text-warning" : "text-info",
            )}
          >
            {isQueued ? t("QUEUED") : t("STEERING")}
          </span>
          {!readOnly && (
            <span className="ml-auto flex items-center gap-1.5">
              {isQueued ? (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => steerInboxItem.mutate({ sessionID, inboxID: item.id })}
                  title={isSessionBusy ? t("Apply to the running task now") : t("Send now")}
                  className={cn(
                    actionClass,
                    "flex items-center gap-1 border border-info/60 bg-info/10 font-semibold text-info hover:bg-info/20",
                  )}
                >
                  <Zap className="h-3 w-3" />
                  {isSessionBusy ? t("Steer now") : t("Send now")}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setDelivery(item.id, "queue")}
                  className={cn(actionClass, "text-muted-foreground hover:bg-accent hover:text-foreground")}
                >
                  {t("Back to queue")}
                </button>
              )}
              <button
                type="button"
                disabled={isPending}
                onClick={() => cancelInboxItem.mutate({ sessionID, inboxID: item.id })}
                className={cn(actionClass, "hover:bg-accent hover:text-foreground")}
              >
                {t("Cancel")}
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function explorationStatus(parts: SessionMessageAssistantTool[]): 'running' | 'completed' | 'failed' {
  if (!isExplorationComplete(parts)) return 'running'
  return explorationFailureCount(parts) > 0 ? 'failed' : 'completed'
}

interface MessageRowProps {
  message: SessionMessageInfo
  nextAssistantMessageId: string | undefined
  isLastUserMessage: boolean
  isSessionBusy: boolean
  onUndoMessage?: (restoredPrompt: string) => void
  editingUserMessageId: string | null
  handleStartEditUserMessage: (userMessageId: string, assistantMessageId: string) => void
  handleCancelEdit: () => void
  sessionID: string
  directory?: string
  repoFullPath?: string
  repoLocalPath?: string
  onFileClick?: (filePath: string, lineNumber?: number) => void
  onChildSessionClick?: (sessionId: string) => void
  onOpenWalkthrough?: (source?: WalkthroughSource) => void
  model?: string
  simpleChatMode: boolean
  showReasoning: boolean
  layout: AssistantLayout | undefined
  explorationExpanded: boolean
  shellOutcomes: ReadonlyMap<string, ShellNoticeOutcome>
  readOnly: boolean
}

const MessageRow = memo(function MessageRow({
  message,
  nextAssistantMessageId,
  isLastUserMessage,
  isSessionBusy,
  onUndoMessage,
  editingUserMessageId,
  handleStartEditUserMessage,
  handleCancelEdit,
  sessionID,
  directory,
  repoFullPath,
  repoLocalPath,
  onFileClick,
  onChildSessionClick,
  onOpenWalkthrough,
  model,
  simpleChatMode,
  showReasoning,
  layout,
  explorationExpanded,
  shellOutcomes,
  readOnly,
}: MessageRowProps) {
  const messageTextContent = getMessageText(message)
  const shellOutcomeFor = (part: SessionMessageAssistant['content'][number]) =>
    part.type === 'tool' ? shellOutcomes.get(backgroundShellID(part) ?? '') : undefined
  const streaming = message.type === 'assistant' && message.time.completed === undefined
  const isEditingThisMessage = editingUserMessageId === message.id
  const canEditUserMessage = !readOnly && isLastUserMessage && !isSessionBusy
  const canUndoUserMessage = !readOnly && isLastUserMessage && !isSessionBusy && onUndoMessage

  if (message.type === "user") {
    if (!hasRenderableContent(message, simpleChatMode, showReasoning))
      return null;

    return (
      <div className="group scroll-mt-3 py-2" data-message-id={message.id} data-user-input={message.id}>
        <div
          className={cn(
            "overflow-hidden rounded-lg border",
            isEditingThisMessage ? "border-info/60 bg-info/10" : "border-warning/60 bg-warning/10",
          )}
        >
          <div
            className={cn(
              "flex min-h-8 items-center gap-2 px-3 py-1 text-xs font-semibold text-foreground",
              isEditingThisMessage ? "bg-info/25" : "bg-warning/25",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "grid h-[18px] w-[18px] place-items-center rounded-full text-background",
                isEditingThisMessage ? "bg-info" : "bg-warning",
              )}
            >
              <UserIcon className="h-3 w-3" />
            </span>
            <span>{t("User")}</span>
            <span className="ml-auto flex items-center gap-2 font-normal text-muted-foreground">
              {((canEditUserMessage && nextAssistantMessageId) || canUndoUserMessage) ? (
                <span className="flex items-center gap-1 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                  {canEditUserMessage && nextAssistantMessageId && (
                    <button
                      onClick={() => handleStartEditUserMessage(message.id, nextAssistantMessageId)}
                      className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
                      title={t("Edit message")}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canUndoUserMessage && (
                    <UserMessageActionButtons
                      sessionId={sessionID}
                      directory={directory}
                      userMessageId={message.id}
                      userMessageContent={messageTextContent}
                      onUndo={onUndoMessage}
                    />
                  )}
                </span>
              ) : null}
              <time dateTime={new Date(message.time.created).toISOString()}>
                {new Date(message.time.created).toLocaleTimeString(intlLocale())}
              </time>
            </span>
          </div>
          <div className="px-4 py-3 text-foreground">
            {isEditingThisMessage && nextAssistantMessageId ? (
              <EditableUserMessage
                sessionId={sessionID}
                directory={directory}
                content={messageTextContent}
                assistantMessageId={nextAssistantMessageId}
                onCancel={handleCancelEdit}
                model={model}
              />
            ) : simpleChatMode ? (
              <ClickableUserMessage
                content={messageTextContent}
                onClick={() => {}}
                isEditable={false}
              />
            ) : (
              <ClickableUserMessage
                content={messageTextContent}
                onClick={() =>
                  handleStartEditUserMessage(
                    message.id,
                    nextAssistantMessageId ?? "",
                  )
                }
                isEditable={false}
              />
            )}
            <UserAttachments
              files={message.files}
              agents={message.agents}
              skills={message.skills}
            />
          </div>
        </div>
      </div>
    );
  }

  if (message.type === "assistant") {
    const hasError = message.error !== undefined;
    if (
      !hasRenderableContent(message, simpleChatMode, showReasoning) &&
      !hasError &&
      !message.retry
    ) {
      return null;
    }
    const showsFileChanges = !simpleChatMode && layout?.fileChanges === true && (message.snapshot?.files?.length ?? 0) > 0
    if (layout && layout.items.length === 0 && !layout.footer && !message.error && !message.retry && !showsFileChanges) {
      return null
    }

    const standaloneSubAgentMessage = isStandaloneSubAgentMessage(message);

    if (standaloneSubAgentMessage) {
      return (
        <div className="flex flex-col group">
          <div className="space-y-1">
            {message.content.filter(isSubagentTool).map((part, partIndex) => (
              <div key={`${message.id}-${part.id}-${partIndex}`}>
                <MessagePart
                  part={part}
                  messageID={message.id}
                  directory={directory}
                  repoFullPath={repoFullPath}
                  repoLocalPath={repoLocalPath}
                  shellOutcome={shellOutcomeFor(part)}
                  onFileClick={onFileClick}
                  onChildSessionClick={onChildSessionClick}
                  onOpenWalkthrough={onOpenWalkthrough}
                />
              </div>
            ))}
          </div>
        </div>
      );
    }

    const items = layout?.items ?? []
    const isFree = (message.cost ?? 0) === 0
    const totalTokens = message.tokens
      ? message.tokens.input +
        message.tokens.output +
        message.tokens.reasoning +
        message.tokens.cache.read
      : 0;

    return (
      <div className="group py-2" data-message-id={message.id}>
        <div
          className="space-y-2"
          data-quote-source={message.id}
          data-quote-time={message.time.completed ?? message.time.created}
          data-speech-role="assistant"
        >
          {items.map((item) => (
            <div key={`${message.id}-${item.key}`}>
              {item.type === 'part' ? (
                <MessagePart
                  part={item.part}
                  messageID={item.messageID}
                  directory={directory}
                  repoFullPath={repoFullPath}
                  repoLocalPath={repoLocalPath}
                  shellOutcome={shellOutcomeFor(item.part)}
                  onFileClick={onFileClick}
                  onChildSessionClick={onChildSessionClick}
                  onOpenWalkthrough={onOpenWalkthrough}
                />
              ) : item.type === 'exploration' ? (
                <TranscriptGroup
                  members={item.members}
                  label={explorationLabel(item.members.map((member) => member.part))}
                  status={explorationStatus(item.members.map((member) => member.part))}
                  defaultExpanded={explorationExpanded}
                  shellOutcomes={shellOutcomes}
                  directory={directory}
                  repoFullPath={repoFullPath}
                  repoLocalPath={repoLocalPath}
                  onFileClick={onFileClick}
                  onChildSessionClick={onChildSessionClick}
                  onOpenWalkthrough={onOpenWalkthrough}
                />
              ) : item.type === 'activity' ? (
                <TranscriptGroup
                  members={item.members}
                  label={activityLabel(item.members, item.live)}
                  status={item.live ? 'running' : activityFailureCount(item.members) > 0 ? 'failed' : 'completed'}
                  defaultExpanded={false}
                  shellOutcomes={shellOutcomes}
                  directory={directory}
                  repoFullPath={repoFullPath}
                  repoLocalPath={repoLocalPath}
                  onFileClick={onFileClick}
                  onChildSessionClick={onChildSessionClick}
                  onOpenWalkthrough={onOpenWalkthrough}
                />
              ) : null}
            </div>
          ))}
          {showsFileChanges && message.snapshot?.files && (
            <StepFileChanges
              files={message.snapshot.files}
              snapshot={message.snapshot.end}
              onFileClick={onFileClick}
            />
          )}
          {message.retry && <RetryPart retry={message.retry} />}
          {message.error && <MessageError error={message.error} />}
        </div>

        {layout?.footer && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {!simpleChatMode && (
            <>
              <span
                style={getAgentStyleVars(message.agent)}
                className="font-medium text-[var(--agent-color)]"
              >
                {message.agent.charAt(0).toUpperCase() + message.agent.slice(1)}
              </span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="text-foreground">{message.model.id}</span>
          {message.time.completed !== undefined ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                {formatDuration(message.time.completed - message.time.created)}
              </span>
            </>
          ) : streaming ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="animate-pulse-subtle text-info">
                {t("streaming")}
              </span>
            </>
          ) : null}
          {!isFree && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                ${(message.cost ?? 0).toFixed(4)} •{" "}
                {t("{tokens} tokens", { tokens: totalTokens })}
              </span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <time
            dateTime={new Date(
              message.time.completed ?? message.time.created,
            ).toISOString()}
          >
            {new Date(
              message.time.completed ?? message.time.created,
            ).toLocaleTimeString(intlLocale())}
          </time>
          <span className="flex items-center gap-1 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
            <CopyButton
              content={messageTextContent}
              title={t("Copy message")}
            />
          </span>
        </div>
        )}
      </div>
    );
  }

  if (message.type === "shell") {
    return <ShellMessage message={message} />;
  }

  if (message.type === "compaction") {
    return <CompactionBanner message={message} />;
  }

  if (message.type === "agent-switched") {
    return (
      <MessageDivider label={t("Agent: {agent}", { agent: message.agent })} />
    );
  }

  if (message.type === "model-switched") {
    return (
      <MessageDivider
        label={t("Model: {model}", {
          model: formatOpenCodeModelRef(message.model),
        })}
      />
    );
  }

  if (message.type === "location-switched") {
    return (
      <MessageDivider
        label={t("Location: {directory}", {
          directory: message.location.directory,
        })}
      />
    );
  }

  if (message.type === "skill") {
    return (
      <div className="my-2 text-xs text-muted-foreground">
        {t("◈ Skill loaded:")}{" "}
        <span className="font-medium text-foreground">{message.name}</span>
      </div>
    );
  }

  if (message.type === "synthetic" || message.type === "system") {
    if (
      message.type === "synthetic" &&
      message.metadata?.source === "manager-report"
    )
      return (
        <TextPart
          text={message.text}
          directory={directory}
          onFileClick={onFileClick}
        />
      );
    return (
      <SessionNotice
        message={message}
        onChildSessionClick={onChildSessionClick}
      />
    );
  }

  return null;
});

interface MessageThreadProps {
  sessionID: string
  directory?: string
  repoFullPath?: string
  repoLocalPath?: string
  messages: SessionMessageInfo[]
  pending: SessionInboxInfo[]
  onFileClick?: (filePath: string, lineNumber?: number) => void
  onChildSessionClick?: (sessionId: string) => void
  onOpenWalkthrough?: (source?: WalkthroughSource) => void
  onUndoMessage?: (restoredPrompt: string) => void
  model?: string
  isSessionBusy?: boolean
  readOnly?: boolean
}

export const MessageThread = memo(function MessageThread({
  sessionID,
  directory,
  repoFullPath,
  repoLocalPath,
  messages,
  pending,
  onFileClick,
  onChildSessionClick,
  onOpenWalkthrough,
  onUndoMessage,
  model,
  isSessionBusy = false,
  readOnly = false,
}: MessageThreadProps) {
  const [editingUserMessageId, setEditingUserMessageId] = useState<string | null>(null)
  const { preferences } = useSettings()
  const simpleChatMode = preferences?.simpleChatMode ?? false
  const showReasoning = preferences?.showReasoning ?? false
  const groupToolCalls = preferences?.groupToolCalls ?? true
  const transcriptVerbosity = preferences?.transcriptVerbosity ?? DEFAULT_TRANSCRIPT_VERBOSITY
  const expandToolCalls = preferences?.expandToolCalls ?? false

  const pendingUserIds = useMemo(
    () => new Set(pending.filter((item) => item.type === 'user').map((item) => item.id)),
    [pending],
  )
  const visibleMessages = useMemo(
    () => (pendingUserIds.size === 0 ? messages : messages.filter((message) => !pendingUserIds.has(message.id))),
    [messages, pendingUserIds],
  )

  const lastUserMessageId = useMemo(() => findLastUserMessageId(visibleMessages), [visibleMessages])

  const layoutStateRef = useRef<{ optionsKey: string; layouts: Map<string, AssistantLayout> } | null>(null)
  const layouts = useMemo(() => {
    const options: TranscriptLayoutOptions = {
      verbosity: transcriptVerbosity,
      grouping: groupToolCalls,
      showReasoning,
      simpleChatMode,
      sessionBusy: isSessionBusy,
    }
    const optionsKey = [transcriptVerbosity, groupToolCalls, showReasoning, simpleChatMode].join('|')
    const previous = layoutStateRef.current
    const next = buildTranscriptLayouts(
      visibleMessages,
      options,
      previous?.optionsKey === optionsKey ? previous.layouts : undefined,
    )
    layoutStateRef.current = { optionsKey, layouts: next }
    return next
  }, [visibleMessages, transcriptVerbosity, groupToolCalls, showReasoning, simpleChatMode, isSessionBusy])
  const explorationExpanded = transcriptVerbosity === 'high' || expandToolCalls

  const shellOutcomesKey = useMemo(
    () =>
      [...collectBackgroundParts(messages).shellNotices]
        .map(([id, outcome]) => `${id}=${outcome}`)
        .join(","),
    [messages],
  )
  const shellOutcomes = useMemo(() => {
    const outcomes = new Map<string, ShellNoticeOutcome>()
    if (!shellOutcomesKey) return outcomes
    for (const entry of shellOutcomesKey.split(',')) {
      const [id, outcome] = entry.split('=')
      const parsedOutcome = shellNoticeOutcomeSchema.safeParse(outcome)
      if (parsedOutcome.success) outcomes.set(id, parsedOutcome.data)
    }
    return outcomes
  }, [shellOutcomesKey])

  const nextAssistantIdByMessageId = useMemo(() => {
    const map = new Map<string, string | undefined>()
    let nextAssistantId: string | undefined
    for (let index = visibleMessages.length - 1; index >= 0; index -= 1) {
      const message = visibleMessages[index]
      map.set(message.id, nextAssistantId)
      if (message.type === 'assistant') {
        nextAssistantId = message.id
      }
    }
    return map
  }, [visibleMessages])

  const handleStartEditUserMessage = useCallback((userMessageId: string) => {
    setEditingUserMessageId(userMessageId);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingUserMessageId(null);
  }, []);

  if (visibleMessages.length === 0 && pending.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        {t("No messages yet. Start a conversation below.")}
      </div>
    );
  }

  return (
    <div className="flex flex-col space-y-2 p-2 overflow-x-hidden">
      {visibleMessages.map((message) => (
        <MessageRow
          key={message.id}
          message={message}
          nextAssistantMessageId={nextAssistantIdByMessageId.get(message.id)}
          isLastUserMessage={message.id === lastUserMessageId}
          isSessionBusy={message.id === lastUserMessageId && isSessionBusy}
          onUndoMessage={onUndoMessage}
          editingUserMessageId={editingUserMessageId === message.id ? editingUserMessageId : null}
          handleStartEditUserMessage={handleStartEditUserMessage}
          handleCancelEdit={handleCancelEdit}
          sessionID={sessionID}
          directory={directory}
          repoFullPath={repoFullPath}
          repoLocalPath={repoLocalPath}
          onFileClick={onFileClick}
          onChildSessionClick={onChildSessionClick}
          onOpenWalkthrough={onOpenWalkthrough}
          model={model}
          simpleChatMode={simpleChatMode}
          showReasoning={showReasoning}
          layout={layouts.get(message.id)}
          explorationExpanded={explorationExpanded}
          shellOutcomes={shellOutcomes}
          readOnly={readOnly}
        />
      ))}
      {pending.map((item) => (
        item.type === 'user'
          ? (
              <QueuedPromptRow
                key={item.id}
                item={item}
                sessionID={sessionID}
                isSessionBusy={isSessionBusy}
                readOnly={readOnly}
              />
            )
          : null
      ))}
    </div>
  );
});
