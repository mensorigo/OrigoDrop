import { uiConfig } from "@/config/ui.config";
import type { ChatItem, FileChatItem } from "@/types/protocol";

export type FileGroupCategory = "media" | "archive" | "document";

export interface FileMessageGroup {
  id: string;
  sender: "self" | "peer";
  category: FileGroupCategory;
  items: FileChatItem[];
  totalBytes: number;
  timestamp: number;
}

export type ChatFeedEntry =
  | { kind: "single"; item: ChatItem; groupId?: string }
  | { kind: "folder"; group: FileMessageGroup };

const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|zst|lz|lz4|cab|iso)$/i;
const MEDIA_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif|mp4|mov|webm|mkv|avi|m4v)$/i;

export function classifyFileCategory(item: FileChatItem): FileGroupCategory {
  if (item.mediaKind === "image" || item.mediaKind === "video") {
    return "media";
  }
  const name = item.name.trim();
  if (MEDIA_EXT_RE.test(name)) {
    return "media";
  }
  if (ARCHIVE_EXT_RE.test(name)) {
    return "archive";
  }
  return "document";
}

export interface BuildFeedEntriesResult {
  entries: ChatFeedEntry[];
  groupsById: Map<string, FileMessageGroup>;
  itemToGroupId: Map<string, string>;
}

export function buildChatFeedEntries(
  messages: ChatItem[],
  expandedGroupIds: ReadonlySet<string>,
  minCount = uiConfig.fileGroupMinCount,
  windowMs = uiConfig.fileGroupWindowMs,
): BuildFeedEntriesResult {
  const entries: ChatFeedEntry[] = [];
  const groupsById = new Map<string, FileMessageGroup>();
  const itemToGroupId = new Map<string, string>();
  const threshold = Math.max(2, minCount);

  let i = 0;
  while (i < messages.length) {
    const current = messages[i];
    if (current.kind !== "file") {
      entries.push({ kind: "single", item: current });
      i += 1;
      continue;
    }

    const category = classifyFileCategory(current);
    const run: FileChatItem[] = [current];
    let j = i + 1;
    while (j < messages.length) {
      const next = messages[j];
      if (next.kind !== "file") break;
      if (next.sender !== current.sender) break;
      if (classifyFileCategory(next) !== category) break;
      if (Math.abs(next.timestamp - run[run.length - 1].timestamp) > windowMs) break;
      run.push(next);
      j += 1;
    }

    if (run.length >= threshold) {
      const groupId = `folder:${current.sender}:${category}:${run[0].id}`;
      const group: FileMessageGroup = {
        id: groupId,
        sender: current.sender,
        category,
        items: run,
        totalBytes: run.reduce((sum, item) => sum + item.size, 0),
        timestamp: run[run.length - 1].timestamp,
      };
      groupsById.set(groupId, group);
      for (const fileItem of run) {
        itemToGroupId.set(fileItem.id, groupId);
      }

      if (expandedGroupIds.has(groupId)) {
        for (const fileItem of run) {
          entries.push({ kind: "single", item: fileItem, groupId });
        }
      } else {
        entries.push({ kind: "folder", group });
      }
    } else {
      for (const fileItem of run) {
        entries.push({ kind: "single", item: fileItem });
      }
    }
    i = j;
  }

  return { entries, groupsById, itemToGroupId };
}
