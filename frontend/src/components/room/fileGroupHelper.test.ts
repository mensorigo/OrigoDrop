import { describe, expect, it } from "vitest";
import { buildChatFeedEntries } from "@/components/room/fileGroupHelper";
import type { ChatItem, FileChatItem } from "@/types/protocol";

function makeFile(
  id: string,
  name: string,
  sender: "self" | "peer",
  timestamp: number,
  mediaKind?: "image" | "video",
): FileChatItem {
  return {
    id,
    fileId: id,
    sender,
    kind: "file",
    name,
    size: 1024,
    progress: 0,
    status: "offered",
    timestamp,
    mediaKind,
  };
}

describe("buildChatFeedEntries", () => {
  it("auto-collapses 4+ consecutive same-category files into a folder entry", () => {
    const msgs: ChatItem[] = [
      makeFile("1", "a.jpg", "self", 1000, "image"),
      makeFile("2", "b.png", "self", 1100, "image"),
      makeFile("3", "c.mp4", "self", 1200, "video"),
      makeFile("4", "d.webp", "self", 1300, "image"),
    ];

    const collapsed = buildChatFeedEntries(msgs, new Set(), 4, 10_000);
    expect(collapsed.entries).toHaveLength(1);
    expect(collapsed.entries[0].kind).toBe("folder");
    if (collapsed.entries[0].kind === "folder") {
      expect(collapsed.entries[0].group.items).toHaveLength(4);
      expect(collapsed.entries[0].group.category).toBe("media");
      expect(collapsed.entries[0].group.totalBytes).toBe(4096);
    }

    const groupId = collapsed.itemToGroupId.get("1")!;
    const expanded = buildChatFeedEntries(msgs, new Set([groupId]), 4, 10_000);
    expect(expanded.entries).toHaveLength(4);
    expect(expanded.entries.every((e) => e.kind === "single" && e.groupId === groupId)).toBe(true);
  });

  it("keeps <=3 files or mixed categories ungrouped", () => {
    const msgs: ChatItem[] = [
      makeFile("1", "a.jpg", "peer", 1000, "image"),
      makeFile("2", "b.jpg", "peer", 1100, "image"),
      makeFile("3", "c.jpg", "peer", 1200, "image"),
      makeFile("4", "report.pdf", "peer", 1300),
    ];

    const result = buildChatFeedEntries(msgs, new Set(), 4, 10_000);
    expect(result.entries).toHaveLength(4);
    expect(result.entries.every((e) => e.kind === "single")).toBe(true);
  });
});
