import { describe, expect, it } from "vitest";
import { parseScheduleNoteGroup, scheduleNoteJobErrors, scheduleNoteTeamPreset } from "../scheduleNotePlanning.js";

describe("pembacaan catatan jadwal harian", () => {
  it("membaca jam bertitik, jam siang singkat, dan mengabaikan istirahat", () => {
    const group = {
      id: "team-6", name: "Team 6 Fikri dan Ilham",
      text: "Jam 8.40: Ibu Maya 628111111111 / service 3 / Suvarna Blok 6\nJam 12: Ibu Lina 628222222222 / service 3 / Suvarna Blok 7\nJam 2: istirahat\nJam 3: Ibu Gatha 628333333333 / service 2 AC / Ruko Pasar 8",
    };
    const jobs = parseScheduleNoteGroup(group, "2026-11-30");
    expect(jobs.map(job => job.time)).toEqual(["08:40", "12:00", "15:00"]);
    expect(jobs.map(job => job.units)).toEqual([3, 3, 2]);
    expect(jobs.every(job => job.service === "Cleaning" && !job.serviceReviewRequired)).toBe(true);
    expect(scheduleNoteTeamPreset(group.name, [{ slot: "Team 06", teknisi: "Fikri" }])?.teknisi).toBe("Fikri");
  });

  it("memakai Cleaning untuk service biasa dan mengikuti keterangan yang jelas", () => {
    const group = {
      id: "team-1", name: "Team 1",
      text: "Jam 9: Ibu Satu 628111111111 / service 1 AC / Blok A No. 1\nJam 10: Ibu Dua 628222222222 / Complain AC bocor / Blok B No. 2\nJam 11: Ibu Tiga 628333333333 / pemasangan 1 unit AC / Blok C No. 3\nJam 12: Ibu Empat 628444444444 / maintenance 1 unit AC / Blok D No. 4",
    };
    expect(parseScheduleNoteGroup(group, "2026-11-30").map(job => job.service))
      .toEqual(["Cleaning", "Complain", "Install", "Maintenance"]);
  });

  it("membaca pemasangan tiga unit tanpa jam selesai dan membuang pemisah alamat terakhir", () => {
    const [job] = parseScheduleNoteGroup({
      id: "team-1", name: "Team 01",
      text: "Jam 9 : Bapak Contoh +62 812-3456-7890 / pemasangan 3 unit AC /pipa, kabel, duct tape, bracket, vacuum / Perumahan Contoh blok F2 no 56 /",
    }, "2026-12-02");
    expect(job).toMatchObject({
      customer: "Bapak Contoh", phone: "6281234567890", service: "Install", units: 3,
      time: "09:00", time_end: "16:30", address: "Perumahan Contoh blok F2 no 56",
      serviceReviewRequired: false, unitsReviewRequired: false,
    });
    expect(scheduleNoteJobErrors({ ...job, team_slot: "Team 01", teknisi: "Teknisi QA" })).toEqual([]);
  });

  it("menjaga nomor kedua dan instruksi dalam catatan tanpa mencampurnya ke alamat", () => {
    const [job] = parseScheduleNoteGroup({
      id: "team-7", name: "Team 7",
      text: "Jam 9: Ibu Aurel 628111111111 / +62 822-2222-2222 / Apartment Tower C No. 22 / pergantian armaplex, bawa duct tape / foto before after",
    }, "2026-11-30");
    expect(job).toMatchObject({ customer: "Ibu Aurel", phone: "628111111111", address: "Apartment Tower C No. 22", service: "Repair" });
    expect(job.raw).toContain("822-2222-2222");
    expect(scheduleNoteJobErrors(job)).toContain("Jumlah unit perlu diperiksa");
  });

  it("mempertahankan garis miring dalam alamat dan menahan pekerjaan tanpa data pelanggan", () => {
    const jobs = parseScheduleNoteGroup({
      id: "team-8", name: "Team 8",
      text: "Jam 9: Temi Risva WhatsApp: 082233333333 / MYZA BSD b8/1 » Lihat Maps: https://maps.google.com/?q=b8%2F1 / service cleaning 4 unit AC\nJam 1: makan siang\nJam 2: Lanjutin tressor vacuum dan pasang doff.",
    }, "2026-11-30");
    expect(jobs[0]).toMatchObject({ customer: "Temi Risva", address: "MYZA BSD b8/1", service: "Cleaning", units: 4 });
    expect(jobs[1].time).toBe("14:00");
    expect(scheduleNoteJobErrors(jobs[1])).toContain("Nomor WhatsApp belum valid");
  });
});
