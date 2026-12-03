import { describe, expect, it } from "vitest";
import { applyScheduleNoteJobWithdrawal, findScheduleNoteOrderMatches, parseScheduleNoteGroup, replaceScheduleNoteReviewRows, sameScheduleNoteReviews, scheduleNoteJobErrors, scheduleNoteJobsPayload, scheduleNoteOrderLink, scheduleNoteReviewRows } from "../scheduleNotePlanning.js";

const validJob = {
  customer: "Pelanggan QA", phone: "081234567890", address: "Alamat QA blok A",
  service: "Cleaning", time: "09:00", time_end: "10:30", units: 2,
  team_slot: "Team 01", teknisi: "Teknisi QA", date: "2026-11-23", raw: "Job QA",
};

describe("schedule note Planning Order confirmation", () => {
  it("previews the reported three-unit installation without a written finish time", () => {
    const [job] = parseScheduleNoteGroup({ id: "note-ws", name: "Team 01",
      text: "Jam 9 : Bapak Ws +62 812-9981-422 / pemasangan 3 unit AC /pipa dspp 1pk,2pk,kabel,duct tape,brecket,vacum,bor / Perumahan Delatinos Santiago Distrik blok F2 no 56 bsd city /" }, "2026-12-03");
    expect(job).toMatchObject({ customer: "Bapak Ws", phone: "628129981422", service: "Install",
      units: 3, time: "09:00", address: "Perumahan Delatinos Santiago Distrik blok F2 no 56 bsd city" });
    expect(job.time_end).toMatch(/^\d\d:\d\d$/);
  });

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
    expect(payload).toMatchObject({ source_raw: "Job QA" });
    const [withCrew] = scheduleNoteJobsPayload([{ ...validJob, groupName: "Team 7 Eri dan Fahmi" }]);
    expect(withCrew.notes).toBe("Team 7 Eri dan Fahmi — Job QA");
    const parsed = parseScheduleNoteGroup({ id: "note-1", name: "Team 1", text: "Jam 9: Bapak Ws 628129981422 / pemasangan 3 unit AC / Perumahan Delatinos BSD" }, validJob.date)[0];
    expect(scheduleNoteJobsPayload([{ ...parsed, orderDraftId: "JOB-SN-source" }])[0].source_block).toBe(parsed.sourceBlock);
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
    expect(job.sourceBlock).toBe("Jam 9: Pelanggan QA 628123456789 / Cleaning 1 unit / Alamat QA blok A");
    const local = { [job.id]: { customer: "Nama hasil koreksi", requestId: "local-only" }, "stale-job": { customer: "Lama" } };
    expect(scheduleNoteReviewRows(group, "2026-11-23", local)).toEqual({ [job.id]: { customer: "Nama hasil koreksi" } });
    expect(replaceScheduleNoteReviewRows(local, { [job.id]: { customer: "Versi sebelumnya" } }, { [job.id]: { customer: "Versi bersama" } }))
      .toMatchObject({ [job.id]: { customer: "Versi bersama" }, "stale-job": { customer: "Lama" } });
  });

  it("compares shared JSON corrections independent of database key order", () => {
    expect(sameScheduleNoteReviews({ job: { units: 2, customer: "Ibu A" } }, { job: { customer: "Ibu A", units: 2 } })).toBe(true);
    expect(sameScheduleNoteReviews({ job: { units: 2 } }, { job: { units: 3 } })).toBe(false);
  });

  it("keeps each linked order on its original job when a new note line is inserted before it", () => {
    const id = "2026-11-23-team-1";
    const oldGroup = { id, name: "Team 1", text: "Jam 9: Pelanggan A 628111111111 / Cleaning 1 AC / Jalan A\nJam 11: Pelanggan B 628222222222 / Repair 1 AC / Jalan B" };
    const original = parseScheduleNoteGroup(oldGroup, "2026-11-23");
    const group = { ...oldGroup,
      text: `Jam 8: Pelanggan Baru 628333333333 / Cleaning 1 AC / Jalan Baru\n${oldGroup.text}`,
      planningOrderIds: ["ORDER-A", "ORDER-B"],
      planningJobLinks: original.map((entry, index) => ({ order_id: index === 0 ? "ORDER-A" : "ORDER-B", raw: entry.raw, source_block: entry.sourceBlock, entry_id: entry.id })),
    };
    const entries = parseScheduleNoteGroup(group, "2026-11-23");
    expect(entries.map((entry, index) => scheduleNoteOrderLink(entry, group, index)?.order_id || null))
      .toEqual([null, "ORDER-A", "ORDER-B"]);
    const correction = { [original[0].id]: { customer: "Pelanggan A diperiksa", requestId: "browser-only" } };
    expect(scheduleNoteReviewRows(group, "2026-11-23", correction)[original[0].id]).toEqual({ customer: "Pelanggan A diperiksa" });
    const changedTime = { ...original[0], sourceBlock: original[0].sourceBlock.replace("Jam 9:", "Jam 10:") };
    expect(scheduleNoteOrderLink(changedTime, group, 0)?.order_id).toBe("ORDER-A");
    expect(applyScheduleNoteJobWithdrawal([{ id: "ORDER-A" }, { id: "ORDER-B" }], {
      order_ids: ["ORDER-A"], orders: [{ id: "ORDER-A", status: "CANCELLED" }],
    })).toEqual([{ id: "ORDER-A", status: "CANCELLED" }, { id: "ORDER-B" }]);
  });
});
