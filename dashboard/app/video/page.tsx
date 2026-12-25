import type { Metadata } from "next";
import { Suspense } from "react";
import { VideoPage } from "@/components/video-page";

export const metadata: Metadata = { title: "Video" };

export default function Page() {
  return (
    <Suspense>
      <VideoPage />
    </Suspense>
  );
}
