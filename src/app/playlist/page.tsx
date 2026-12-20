import { PlaylistClient } from "@/components/playlist/playlist-client";

export default async function PlaylistPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const raw = params.id;
  const initialId = (Array.isArray(raw) ? raw[0] : raw) ?? null;
  return <PlaylistClient initialId={initialId} />;
}
