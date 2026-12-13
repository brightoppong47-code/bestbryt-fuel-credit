import { Component, type ReactNode } from "react";
import { useAuthActions } from "@convex-dev/auth/react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api.js";
import { Skeleton } from "@/components/ui/skeleton.tsx";

// Protected queries can fail just before the account subscription reports a
// suspension or role change. Keep that race inside the authenticated layout so
// the account subscription can replace the page with the appropriate screen.
class ProtectedContentBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="p-6" role="alert">
      <h1 className="text-xl font-bold">Checking account access</h1>
      <p className="mt-2 text-muted-foreground">The account or its data may have changed. If this message remains, try again.</p>
      <button className="mt-4 rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={() => this.setState({ failed: false })}>Try again</button>
    </main>;
  }
}

export function SessionGate({ children }: { children: ReactNode }) {
  const currentUser = useQuery(api.users.getCurrentUserData);
  const { signOut } = useAuthActions();
  if (currentUser === undefined) return <div className="p-6"><Skeleton className="h-10 w-48"/><p className="mt-3 text-muted-foreground">Loading account...</p></div>;
  if (currentUser === null) return <main className="p-6">
    <h1 className="text-xl font-bold">Account not found</h1>
    <p className="mt-2 text-muted-foreground">Your login is not linked to an active staff account. Please contact the administrator.</p>
    <button className="mt-4 rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={() => void signOut()}>Sign out</button>
  </main>;
  return <ProtectedContentBoundary key={`${currentUser._id}:${currentUser.role}`}>{children}</ProtectedContentBoundary>;
}
