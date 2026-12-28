
import { it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import { ConvexProvider } from "./convex";

vi.mock("@convex-dev/auth/react", () => ({
  ConvexAuthProvider: ({
    children,
    client,
    shouldHandleCode,
  }: {
    children: ReactNode;
    client: unknown;
    shouldHandleCode?: boolean;
  }) => (
    <div
      data-testid="password-provider"
      data-client-configured={String(Boolean(client))}
      data-handle-code={String(shouldHandleCode)}
    >
      {children}
    </div>
  ),
}));

vi.mock("convex/react", () => ({
  ConvexReactClient: class {
    constructor(public url: string) {}
  },
}));

afterEach(() => {
  cleanup();
});

it("uses Convex Auth as the application authentication provider", () => {
  render(
    <ConvexProvider>
      App content
    </ConvexProvider>
  );

  expect(
    screen.getByTestId("password-provider")
  ).toHaveTextContent("App content");

  expect(
    screen.queryByTestId("original-provider")
  ).toBeNull();
});

it("configures the Convex client and disables automatic URL code handling", () => {
  render(
    <ConvexProvider>
      App content
    </ConvexProvider>
  );

  const provider = screen.getByTestId("password-provider");

  expect(provider).toHaveAttribute(
    "data-client-configured",
    "true"
  );

  expect(provider).toHaveAttribute(
    "data-handle-code",
    "false"
  );
});
