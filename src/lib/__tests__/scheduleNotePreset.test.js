import { describe, expect, it } from "vitest";
import { scheduleNoteDraftForGroup, scheduleNoteTeamPreset } from "../scheduleNotePlanning.js";

const presets = [
  { slot: "Team 1", teknisi: "Andi" },
  { slot: "Team 2", teknisi: "Budi" },
  { slot: "Team 3", teknisi: "Cici" },
];

describe("teknisi default Papan Catatan", () => {
  it("mencocokkan setiap nomor tim dengan Team Preset", () => {
    expect(scheduleNoteTeamPreset("Team 01", presets)).toEqual(presets[0]);
    expect(scheduleNoteTeamPreset("team 2", presets)).toEqual(presets[1]);
    expect(scheduleNoteTeamPreset("Team 3", presets)).toEqual(presets[2]);
    expect(scheduleNoteTeamPreset("Tim khusus", presets)).toBeNull();
  });

  it("mengisi default tanpa menimpa koreksi teknisi manual", () => {
    const entry = { id: "job-1", customer: "Ibu Nadia" };
    const group = { name: "Team 2" };
    expect(scheduleNoteDraftForGroup(entry, group, {}, presets)).toMatchObject({ team_slot: "Team 2", teknisi: "Budi" });
    expect(scheduleNoteDraftForGroup(entry, group, { teknisi: "Andi" }, presets)).toMatchObject({ team_slot: "Team 2", teknisi: "Andi" });
    expect(scheduleNoteDraftForGroup(entry, group, { team_slot: "Team 3" }, presets)).toMatchObject({ team_slot: "Team 3", teknisi: "Cici" });
  });
});
