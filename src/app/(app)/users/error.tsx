"use client";

import { Button } from "@/components/ui/button";

export default function UsersError({ reset }: { reset: () => void }) {
  return <div role="alert" className="space-y-3 p-4">
    <p>The user directory could not be loaded.</p>
    <Button type="button" variant="outline" onClick={reset}>Try again</Button>
  </div>;
}
