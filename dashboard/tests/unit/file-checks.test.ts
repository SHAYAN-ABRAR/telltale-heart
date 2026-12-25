import { describe, expect, test } from "vitest";
import { sniff } from "@/lib/container";
import { checkDates, checkSignature, checkSoftware, readDate } from "@/lib/file-checks";
import { findSources, type MediaTrack } from "@/lib/signatures";

const head = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const general = (fields: Record<string, unknown>): MediaTrack[] => [{ "@type": "General", ...fields }];

describe("file type", () => {
  test("is read from the content", () => {
    expect(sniff(head("\0\0\0\x20ftypisom\0\0\x02\0"))).toBe("MP4");
    expect(sniff(head("\0\0\0\x14ftypqt  \0\0\x02\0"))).toBe("QuickTime");
    expect(sniff(head("\0\0\x10\0moov\0\0\0\x6c"))).toBe("QuickTime");
    expect(sniff(head("\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm\x42\x87"))).toBe("WebM");
    expect(sniff(head("\x1a\x45\xdf\xa3\xa3\x42\x82\x88matroska\x42\x87"))).toBe("Matroska");
  });
  test("is null for anything else", () => {
    for (const other of ["", "RIFF\x24\0\0\0AVI LIST", "\x89PNG\r\n\x1a\n", "%PDF-1.7", "\x1a\x45\xdf\xa3\x42\x82\x83foo"])
      expect(sniff(head(other))).toBeNull();
  });
  test("is held against the file name", () => {
    expect(checkSignature("a.mp4", "MP4").level).toBe("verified");
    expect(checkSignature("holiday.v2.MKV", "WebM").level).toBe("verified");
    expect(checkSignature("a.mp4", "WebM")).toMatchObject({ level: "anomaly", summary: "The name says MP4, but the content is WebM." });
    expect(checkSignature("video", "MP4").level).toBe("notice");
  });
});

describe("software", () => {
  const names = (tracks: MediaTrack[]) => findSources(tracks).map(({ kind, name }) => [kind, name]);
  test("finds what editors, encoders and cameras leave", () => {
    expect(names(general({ Encoded_Application: "Lavf58.17.103" }))).toEqual([["converter", "FFmpeg (Lavf58.17.103)"]]);
    expect(names(general({ extra: { software: "Adobe Premiere Pro 2025 (Windows)" } }))).toEqual([["editor", "Adobe Premiere Pro"]]);
    expect(names(general({ Encoded_Hardware_CompanyName: "Apple", Encoded_Hardware_Name: "iPhone 15" }))).toEqual([["camera", "Apple iPhone 15"]]);
  });
  test("isn't misled by what people write themselves", () => {
    const words = { Title: "Las Vegas trip", Movie: "Handbrake turns", Comment: "Canon in D", Description: "Edited in Final Cut Pro" };
    expect(names(general({ ...words, extra: { com_apple_quicktime_description: "An Adobe house" } }))).toEqual([]);
  });
  test("still finds the few names that programs leave in such fields", () => {
    expect(names(general({ Performer: "FLIR One" }))).toEqual([["camera", "FLIR"]]);
    expect(names(general({ Comment: "vid:v0200fg10000c1b2c3d4e5f6g7h8" })).map(([kind]) => kind)).toEqual(["platform"]);
    const track = { "@type": "Video", Title: "ISO Media file produced by Google Inc. Created on: 10/05/2018." };
    expect(names([track]).map(([kind]) => kind)).toEqual(["platform"]);
  });
  test("a camera passes, a program doesn't, and nothing says nothing", () => {
    const camera = { Encoded_Hardware_CompanyName: "Apple", Encoded_Hardware_Name: "iPhone 15" };
    expect(checkSoftware(general(camera)).level).toBe("verified");
    expect(checkSoftware(general({ ...camera, Encoded_Application: "Lavf60.3.100" }))).toMatchObject({
      level: "anomaly",
      summary: "Written by software, not by a camera: FFmpeg (Lavf60.3.100). It also names a device: Apple iPhone 15.",
    });
    expect(checkSoftware(general({})).level).toBe("notice");
  });
});

describe("dates", () => {
  test("need a time and a zone", () => {
    expect(readDate("2024-05-04 10:00:00 UTC")).toBe(Date.UTC(2024, 4, 4, 10));
    expect(readDate("2024-05-04T12:00:00+0200")).toBe(Date.UTC(2024, 4, 4, 10));
    for (const vague of ["2024", "2024-05-04", "2024-05-04 10:00:00", undefined]) expect(readDate(vague)).toBeNull();
  });
  const level = (first: string, second: string, seconds = 10) =>
    checkDates(general({ Encoded_Date: first, Tagged_Date: second }), seconds).level;
  test("of an untouched file agree", () => {
    expect(level("2024-05-04 10:00:00 UTC", "2024-05-04 10:00:12 UTC")).toBe("verified");
    // Some cameras write one date when they start and the other when they stop.
    expect(level("2024-05-04 10:00:00 UTC", "2024-05-04 10:40:00 UTC", 2400)).toBe("verified");
  });
  test("far apart are an anomaly, unless a time zone explains it", () => {
    expect(level("2024-05-04 10:00:00 UTC", "2024-05-09 18:21:00 UTC")).toBe("anomaly");
    expect(level("2024-05-04 10:00:00 UTC", "2024-05-04 13:17:00 UTC")).toBe("anomaly");
    expect(level("2024-05-04 10:00:00 UTC", "2024-05-04 12:00:05 UTC")).toBe("notice");
  });
  test("are not judged if there is only one, or none", () => {
    expect(checkDates(general({ Encoded_Date: "2024-05-04 10:00:00 UTC" }), 10).level).toBe("skipped");
    expect(checkDates(general({}), 10).level).toBe("notice");
  });
});
