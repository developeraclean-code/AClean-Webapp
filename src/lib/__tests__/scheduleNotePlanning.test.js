import { describe, expect, it } from "vitest";
import { findScheduleNoteOrderMatches, parseScheduleNoteGroup, replaceScheduleNoteReviewRows, sameScheduleNoteReviews, scheduleNoteJobErrors, scheduleNoteJobsPayload, scheduleNoteReviewRows } from "../scheduleNotePlanning.js";

const validJob = {
  customer: "Pelanggan QA", phone: "081234567890", address: "Alamat QA blok A",
  service: "Cleaning", time: "09:00", time_end: "10:30", units: 2,
  team_slot: "Team 01", teknisi: "Teknisi QA", date: "2026-11-23", raw: "Job QA",
};

describe("schedule note Planning Order confirmation", () => {
  it("requires every field the Planning Order transaction needs", () => {
    expect(scheduleNoteJobErrors(validJob)).toEqual([]);
    expect(scheduleNoteJobErrors({ ...validJob, customer: "", phone: "", address: "", team_slot: "", teknisi: "" }))
      .toEqual(expect.arrayContaining([
        "Nama pelanggan belum lengkap", "Nomor WhatsApp belum valid", "Alamat belum lengkap",
        "Tim Planning belum dipilih", "Teknisi belum dipilih",
      ]));
  });

  it("normalizes Indonesian phones and emits only order fields", () => {
    const [payload] = scheduleNoteJobsPayload([{ ...validJob, orderDraftId: "JOB-SN-test", phone: "+62 812-3456-7890" }]);
    expect(payload).toMatchObject({
      id: "JOB-SN-test", customer: "Pelanggan QA", phone: "6281234567890",
      date: "2026-11-23", service: "Cleaning", units: 2, team_slot: "Team 01",
      teknisi: "Teknisi QA", notes: "Job QA",
    });
    expect(payload).not.toHaveProperty("requestId");
    const [withCrew] = scheduleNoteJobsPayload([{ ...validJob, groupName: "Team 7 Eri dan Fahmi" }]);
    expect(withCrew.notes).toBe("Team 7 Eri dan Fahmi — Job QA");
  });

  it("separates an existing job from another visit on the same date", () => {
    const orders = [
      { id: "EXACT", phone: "+62 812-3456-7890", date: validJob.date, time: "09:00:00", service: "Cleaning", units: 2, status: "PENDING" },
      { id: "RELATED", phone: "6281234567890", date: validJob.date, time: "14:00", service: "Repair", units: 1, status: "PENDING" },
      { id: "CANCELLED", phone: validJob.phone, date: validJob.date, time: "09:00", service: "Cleaning", units: 2, status: "CANCELLED" },
      { id: "ANOTHER_DAY", phone: validJob.phone, date: "2026-11-24", time: "09:00", service: "Cleaning", units: 2, status: "PENDING" },
    ];
    const matches = findScheduleNoteOrderMatches(validJob, orders);
    expect(matches.exact.map(order => order.id)).toEqual(["EXACT"]);
    expect(matches.related.map(order => order.id)).toEqual(["RELATED"]);
  });

  it("stores only current job corrections and replaces remote group corrections", () => {
    const group = { id: "2026-11-23-team-1", name: "Team 1", text: "Jam 9: Pelanggan QA 628123456789 / Cleaning 1 unit / Alamat QA blok A" };
    const [job] = parseScheduleNoteGroup(group, "2026-11-23");
    const local = { [job.id]: { customer: "Nama hasil koreksi", requestId: "local-only" }, "stale-job": { customer: "Lama" } };
    expect(scheduleNoteReviewRows(group, "2026-11-23", local)).toEqual({ [job.id]: { customer: "Nama hasil koreksi" } });
    expect(replaceScheduleNoteReviewRows(local, { [job.id]: { customer: "Versi sebelumnya" } }, { [job.id]: { customer: "Versi bersama" } }))
      .toMatchObject({ [job.id]: { customer: "Versi bersama" }, "stale-job": { customer: "Lama" } });
  });

  it("compares shared JSON corrections independent of database key order", () => {
    expect(sameScheduleNoteReviews({ job: { units: 2, customer: "Ibu A" } }, { job: { customer: "Ibu A", units: 2 } })).toBe(true);
    expect(sameScheduleNoteReviews({ job: { units: 2 } }, { job: { units: 3 } })).toBe(false);
  });
});
