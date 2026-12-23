// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import Status from "./Status";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("checks the same-origin rewrite and supports recovery", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ status: "unavailable", postgres: true, redis: false }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ status: "ready", postgres: true, redis: true }));
  vi.stubGlobal("fetch", fetcher);
  render(<Status />);
  screen.getByText("Frap-E");
  screen.getByText("Checking services…");
  await screen.findByText("Service unavailable");
  screen.getByText("Unavailable");
  expect(fetcher).toHaveBeenCalledWith("/health/ready", expect.objectContaining({ cache: "no-store" }));
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText("All systems healthy");
});

it("reports unknown dependencies when the API cannot be reached", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error()));
  render(<Status />);
  await screen.findByText("Service unavailable");
  expect(screen.getAllByText("Unknown")).toHaveLength(2);
});
