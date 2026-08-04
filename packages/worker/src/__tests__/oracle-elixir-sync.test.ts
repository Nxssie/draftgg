import { describe, it, expect } from "bun:test";
import {
  parseEmbeddedFolderView,
  selectSeasonFiles,
  seasonYears,
} from "../jobs/oracle-elixir-sync";

// Trimmed-down copy of Drive's embeddedfolderview markup (structure verified
// against the live Oracle's Elixir folder, 2026-07).
const FOLDER_HTML = `
<div class="flip-entries"><div class="flip-entry" id="entry-12syQsRH2QnKrQZTQQ6G5zyVeTG2pAYvu" tabindex="0" role="link"><div class="flip-entry-info"><a href="https://drive.google.com/file/d/12syQsRH2QnKrQZTQQ6G5zyVeTG2pAYvu/view?usp=drive_web" target="_blank"><div class="flip-entry-visual"></div></a><a href="https://drive.google.com/file/d/12syQsRH2QnKrQZTQQ6G5zyVeTG2pAYvu/view?usp=drive_web" target="_blank"><div class="flip-entry-title">2014_LoL_esports_match_data_from_OraclesElixir.csv</div></a></div></div><div class="flip-entry" id="entry-1hnpbrUpBMS1TZI7IovfpKeZfWJH1Aptm" tabindex="0" role="link"><div class="flip-entry-info"><a href="https://drive.google.com/file/d/1hnpbrUpBMS1TZI7IovfpKeZfWJH1Aptm/view?usp=drive_web" target="_blank"><div class="flip-entry-title">2026_LoL_esports_match_data_from_OraclesElixir.csv</div></a></div></div></div>
`;

describe("parseEmbeddedFolderView", () => {
  it("extracts file ids and names", () => {
    const entries = parseEmbeddedFolderView(FOLDER_HTML);
    expect(entries).toEqual([
      { id: "12syQsRH2QnKrQZTQQ6G5zyVeTG2pAYvu", name: "2014_LoL_esports_match_data_from_OraclesElixir.csv" },
      { id: "1hnpbrUpBMS1TZI7IovfpKeZfWJH1Aptm", name: "2026_LoL_esports_match_data_from_OraclesElixir.csv" },
    ]);
  });

  it("returns an empty list for HTML without entries", () => {
    expect(parseEmbeddedFolderView("<html><body>nothing</body></html>")).toEqual([]);
  });
});

describe("selectSeasonFiles", () => {
  const entries = [
    { id: "a", name: "2025_LoL_esports_match_data_from_OraclesElixir.csv" },
    { id: "b", name: "2026_LoL_esports_match_data_from_OraclesElixir.csv" },
    { id: "c", name: "README.txt" },
    { id: "d", name: "2026_LoL_esports_match_data_from_OraclesElixir.csv.bak" },
  ];

  it("keeps only the requested season files", () => {
    expect(selectSeasonFiles(entries, [2026])).toEqual([
      { id: "b", name: "2026_LoL_esports_match_data_from_OraclesElixir.csv" },
    ]);
  });

  it("supports multiple years (January rollover)", () => {
    expect(selectSeasonFiles(entries, [2025, 2026]).map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("seasonYears", () => {
  it("returns only the current year outside January", () => {
    expect(seasonYears(new Date(Date.UTC(2026, 6, 15)))).toEqual([2026]);
  });

  it("includes the previous year in January", () => {
    expect(seasonYears(new Date(Date.UTC(2027, 0, 10)))).toEqual([2026, 2027]);
  });
});
