import { describe, expect, it } from "vitest";
import { parseGuestCsv, toCsv } from "@/lib/csv";

describe("parseGuestCsv", () => {
  it("maps aliases, normalises, dedupes and collects custom fields", () => {
    const csv = [
      "Full Name,Mobile Number,Side,Family,Tags,Table No.",
      "Priya Sharma,98765 43210,Bride,Sharma,family; mehendi,5",
      "Rahul,+91 98765 43210,Groom,,,6", // duplicate phone
      "No Phone,,Bride,,,",
      ",9876500000,,,,",
      "Bad,12345,,,,",
      "Anil Kumar,0091 99999 88888,groom,Kumar,FRIENDS|college,",
    ].join("\n");
    const r = parseGuestCsv(csv);
    expect(r.mapped).toMatchObject({ name: "Full Name", phone: "Mobile Number", side: "Side", group: "Family", tags: "Tags" });
    expect(r.customColumns).toEqual(["Table No."]);
    expect(r.valid.map((v) => v.phoneE164)).toEqual(["+919876543210", "+919999988888"]);
    expect(r.valid[0]).toMatchObject({ name: "Priya Sharma", side: "Bride", groupName: "Sharma", tags: ["family", "mehendi"], custom: { table_no: "5" } });
    expect(r.valid[1]!.tags).toEqual(["friends", "college"]);
    expect(r.duplicatesInFile).toEqual([{ line: 3, phoneE164: "+919876543210", firstLine: 2 }]);
    expect(r.rejected.map((x) => [x.line, x.reason])).toEqual([
      [4, "missing phone"],
      [5, "missing name"],
      [6, "invalid number for its country"],
    ]);
  });

  it("requires name and phone columns", () => {
    const r = parseGuestCsv("foo,bar\n1,2");
    expect(r.valid).toHaveLength(0);
    expect(r.rejected[0]!.reason).toMatch(/name.*phone/);
  });

  it("handles a UTF-8 BOM and Hindi names", () => {
    const r = parseGuestCsv("﻿name,phone\nसीता देवी,9876543210\n");
    expect(r.valid[0]!.name).toBe("सीता देवी");
  });
});

describe("toCsv", () => {
  it("escapes quotes/commas and neutralises formulas", () => {
    const out = toCsv([{ a: 'He said "hi", ok', b: "=HYPERLINK(1)", c: "+919876543210" }], ["a", "b", "c"]);
    expect(out).toBe('﻿a,b,c\r\n"He said ""hi"", ok",\'=HYPERLINK(1),+919876543210');
  });
});
