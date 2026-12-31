import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifyPostIndexed } from "@/lib/index-api";

const POST_URI = "at://did:plc:me/net.shino3.trailcast.post/p1";

describe("notifyPostIndexed", () => {
  // 実 API に触れないよう fetch は必ずモックにする
  const fetchMock = vi.fn<typeof fetch>();
  const warn = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    warn.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(warn);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keepalive 付きで通知し、成功時は警告しない", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));

    await notifyPostIndexed(POST_URI);

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/index/post",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ postUri: POST_URI }),
        keepalive: true,
      }),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([400, 502])("%i 応答は警告に残し、例外は投げない", async (status) => {
    fetchMock.mockResolvedValue(new Response("{}", { status }));

    await expect(notifyPostIndexed(POST_URI)).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "[index] write-through failed",
      POST_URI,
      status,
    );
  });

  it("通信に失敗しても例外を投げない", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(notifyPostIndexed(POST_URI)).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledOnce();
  });
});
