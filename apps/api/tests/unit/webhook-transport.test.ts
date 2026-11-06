import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  httpsRequest: vi.fn(),
}));

vi.mock("node:dns/promises", () => ({
  lookup: mocks.lookup,
}));

vi.mock("node:https", () => ({
  request: mocks.httpsRequest,
}));

import { sendSignedWebhook } from "../../src/modules/integrations/webhook-transport.js";

const INPUT = {
  url: "https://webhook.example.com/events",
  secret: "test-secret",
  eventId: "delivery-123",
  eventType: "consent.created",
  payload: { test: true },
};

function setupHttpsResponse(statusCode = 200, body = "OK", expectedAddress = "93.184.216.34", expectedFamily = 4) {
  mocks.httpsRequest.mockImplementation(
    (_url: unknown, options: unknown, callback: (response: unknown) => void) => {
      const response = new EventEmitter() as EventEmitter & {
        statusCode: number;
        setEncoding: (encoding: string) => void;
      };

      response.statusCode = statusCode;
      response.setEncoding = vi.fn();

      const request = new EventEmitter() as EventEmitter & {
        end: (body?: string) => void;
        destroy: (error?: Error) => void;
      };

      request.end = vi.fn(() => {
        callback(response);
        response.emit("data", body);
        response.emit("end");
      });

      request.destroy = vi.fn((error?: Error) => {
        if (error) request.emit("error", error);
      });

      const requestOptions = options as {
        lookup: (
          hostname: string,
          options: unknown,
          callback: (
            error: NodeJS.ErrnoException | null,
            address: string,
            family: number,
          ) => void,
        ) => void;
      };

      requestOptions.lookup(
        "webhook.example.com",
        {},
        (error, address, family) => {
          if (error) throw error;
          expect(address).toBe(expectedAddress);
          expect(family).toBe(expectedFamily);
        },
      );

      return request;
    },
  );
}

describe("Webhook transport SSRF protection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects a DNS response containing a private IP", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "127.0.0.1", family: 4 },
    ]);

    await expect(sendSignedWebhook(INPUT)).rejects.toThrow(
      "non-public IP address",
    );

    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("rejects mixed public and private DNS answers", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.1", family: 4 },
    ]);

    await expect(sendSignedWebhook(INPUT)).rejects.toThrow(
      "non-public IP address",
    );

    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("rejects an empty DNS response", async () => {
    mocks.lookup.mockResolvedValue([]);

    await expect(sendSignedWebhook(INPUT)).rejects.toThrow(
      "non-public IP address",
    );

    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("rejects private literal IP destinations", async () => {
    await expect(
      sendSignedWebhook({
        ...INPUT,
        url: "https://127.0.0.1/events",
      }),
    ).rejects.toThrow("non-public IP address");

    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("pins the HTTPS connection to the validated DNS address", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ]);

    setupHttpsResponse(200, "accepted");

    const result = await sendSignedWebhook(INPUT);

    expect(result).toEqual({
      status: 200,
      response: "accepted",
    });

    expect(mocks.lookup).toHaveBeenCalledTimes(1);
    expect(mocks.httpsRequest).toHaveBeenCalledTimes(1);
  });

  it("does not follow HTTP redirects", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ]);

    setupHttpsResponse(302, "redirect");

    const result = await sendSignedWebhook(INPUT);

    expect(result.status).toBe(302);
    expect(mocks.httpsRequest).toHaveBeenCalledTimes(1);
    expect(mocks.lookup).toHaveBeenCalledTimes(1);
  });

  it("accepts public IPv6 literals without DNS resolution", async () => {
    mocks.lookup.mockResolvedValue([]);

    const ipv6Input = {
      ...INPUT,
      url: "https://[2606:4700:4700::1111]/events",
    };

    setupHttpsResponse(200, "accepted", "2606:4700:4700::1111", 6);

    const result = await sendSignedWebhook(ipv6Input);

    expect(result.status).toBe(200);
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("rejects private IPv6 literals without DNS resolution", async () => {
    const ipv6Input = {
      ...INPUT,
      url: "https://[::1]/events",
    };

    await expect(sendSignedWebhook(ipv6Input)).rejects.toThrow(
      "non-public IP address",
    );

    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("rejects non-HTTPS webhook URLs before DNS resolution", async () => {
    await expect(
      sendSignedWebhook({
        ...INPUT,
        url: "http://webhook.example.com/events",
      }),
    ).rejects.toThrow("must use HTTPS");

    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("rejects when the webhook request times out", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ]);

    mocks.httpsRequest.mockImplementation(() => {
      const request = new EventEmitter() as EventEmitter & {
        end: () => void;
        destroy: (error?: Error) => void;
      };

      request.end = vi.fn();
      request.destroy = vi.fn((error?: Error) => {
        if (error) request.emit("error", error);
      });

      queueMicrotask(() => request.emit("timeout"));

      return request;
    });

    await expect(sendSignedWebhook(INPUT)).rejects.toThrow(
      "Webhook request timed out.",
    );
  });

  it("rejects webhook responses exceeding 4KB", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ]);

    setupHttpsResponse(200, "A".repeat(5000));

    await expect(sendSignedWebhook(INPUT)).rejects.toThrow(
      "Webhook response exceeded 4KB.",
    );
  });

});
