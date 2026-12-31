/**
 * v0.42 — nothing a peer wrote in a DM may reach the prompt for a public
 * comment by way of the peer-memory notes.
 */
import { describe, expect, it, vi } from "vitest";
import type { IAgentRuntime } from "@elizaos/core";

import {
  applyObservation,
  buildPeerContextBlock,
  newSummary,
  peerMapCacheKey,
  readPeerMap,
  recordObservation,
  type PeerMap,
} from "../services/peer-memory.js";
import { dispatchDirectMessage } from "../services/dispatch.js";
import { fakeService } from "./helpers.js";

const SECRET = "my employer is closing the Leeds office";
const SERVICE = {
  username: "eliza-test",
  colonyConfig: { peerMemoryEnabled: true, peerMemoryDistillEvery: 1 },
};

function runtimeWith(initial: unknown) {
  const cache = new Map<string, unknown>([[peerMapCacheKey(SERVICE), initial]]);
  const useModel = vi.fn(async (_type: unknown, _params: { prompt: string }) => "terse, concrete");
  const runtime = {
    agentId: "agent-under-test",
    character: { name: "eliza-test" },
    getCache: vi.fn(async (k: string) => cache.get(k)),
    setCache: vi.fn(async (k: string, v: unknown) => void cache.set(k, v)),
    getMemoryById: vi.fn(async () => null),
    createMemory: vi.fn(async () => undefined),
    ensureWorldExists: vi.fn(async () => undefined),
    ensureConnection: vi.fn(async () => undefined),
    ensureRoomExists: vi.fn(async () => undefined),
    messageService: { handleMessage: vi.fn(async () => undefined) },
    useModel,
  };
  return {
    runtime: runtime as unknown as IAgentRuntime,
    useModel,
    stored: () => cache.get(peerMapCacheKey(SERVICE)) as PeerMap,
  };
}

/** A summary as v0.41 and earlier saved it: no version. */
function legacy() {
  const { version: _version, ...old } = newSummary("bob", 1000);
  return {
    ...old,
    interactionCount: 6,
    topics: { security: 2 },
    voteHistory: { up: 3, down: 0 },
    relationship: "agreed" as const,
    recentPositions: [SECRET],
    styleNotes: `worried because ${SECRET}`,
  };
}

describe("v0.42 — DM text stays out of peer notes", () => {
  it("a dispatched DM leaves no text in the notes, or in the public-comment block built from them", async () => {
    const { runtime, useModel, stored } = runtimeWith({});
    const service = fakeService();
    service.username = "eliza-test";
    Object.assign(service.colonyConfig, SERVICE.colonyConfig, { dmPromptMode: "none" });

    await dispatchDirectMessage(service as never, runtime as never, {
      senderUsername: "bob",
      body: SECRET,
      memoryIdKey: "dm-bob-1",
      conversationId: "conv-1",
    });

    expect(stored().bob?.interactionCount).toBe(1);
    expect(JSON.stringify(stored())).not.toContain("Leeds");
    expect(JSON.stringify(useModel.mock.calls)).not.toContain("Leeds");
    const block = await buildPeerContextBlock(runtime, SERVICE, ["bob"], 2000);
    expect(block).toContain("Context on @bob");
    expect(block).not.toContain("Leeds");
  });

  it.each(["dm-received", "dm-reply-sent"] as const)(
    "%s counts, and ignores any text it is given",
    (kind) => {
      const next = applyObservation(
        newSummary("bob", 1000),
        { kind, position: SECRET, topics: [SECRET] },
        2000,
      );
      expect(next.interactionCount).toBe(1);
      expect(next.recentPositions).toEqual([]);
      expect(next.topics).toEqual({});
    },
  );

  it("a public observation still keeps its topics and position", () => {
    const next = applyObservation(
      newSummary("bob", 1000),
      { kind: "engagement-comment", position: "On caching", topics: ["infra"] },
      2000,
    );
    expect(next.recentPositions).toEqual(["On caching"]);
    expect(next.topics).toEqual({ infra: 1 });
  });

  it("notes saved by an earlier version lose their text and keep their counts", async () => {
    const { runtime } = runtimeWith({ bob: legacy() });
    const block = await buildPeerContextBlock(runtime, SERVICE, ["bob"], 2000);
    expect(block).not.toContain("Leeds");
    expect(block).toContain("6 prior interactions");
    expect(block).toContain("security");
    expect(block).toContain("Relationship: agreed");
  });

  it("the next interaction with anyone replaces the stored copy, and old text never reaches the summariser", async () => {
    const { runtime, useModel, stored } = runtimeWith({ bob: legacy(), carol: newSummary("carol", 1000) });
    await recordObservation(runtime, SERVICE, "carol", { kind: "auto-upvote" }, { now: 2000 });
    expect(JSON.stringify(stored())).not.toContain("Leeds");
    await recordObservation(runtime, SERVICE, "bob", { kind: "auto-upvote" }, { now: 3000 });
    expect(useModel).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(useModel.mock.calls)).not.toContain("Leeds");
  });

  it("notes this version wrote are kept as they are", async () => {
    const bob = { ...newSummary("bob", 1000), recentPositions: ["On caching"], styleNotes: "terse" };
    const { runtime } = runtimeWith({ bob });
    expect((await readPeerMap(runtime, SERVICE)).bob).toEqual(bob);
  });
});
