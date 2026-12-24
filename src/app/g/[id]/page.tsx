import type { Metadata } from "next";
import { GroupRoom } from "@/components/GroupRoom";

export const metadata: Metadata = { title: "Join a group order on Twiggy", robots: { index: false } };

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  return <GroupRoom id={(await params).id} />;
}
