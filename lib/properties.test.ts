import { describe, expect, it, vi } from "vitest";
import { parseFrontmatter } from "./frontmatter";
import { fieldsOf, frontmatterState, inferType, propertyLines, readPropertyTypes, readPropertyTypesOnServer, removeField, setField, subscribePropertyTypes, writePropertyType, yamlValue } from "./properties";

const note = (block: string, body = "Body text.\n") => `---\n${block}\n---\n${body}`;

describe("the type a property reads as", () => {
  it("knows Obsidian's default properties are lists, whatever they hold", () => {
    expect(inferType("aliases", ["One Name"], false)).toBe("list");
    expect(inferType("cssclasses", ["wide"], false)).toBe("list");
    expect(inferType("tags", ["journal"], false)).toBe("tags");
  });

  it("reads the value when nothing says otherwise", () => {
    expect(inferType("year", ["1977"], false)).toBe("number");
    expect(inferType("pie", ["3.14"], false)).toBe("number");
    expect(inferType("favorite", ["true"], false)).toBe("checkbox");
    expect(inferType("date", ["2020-08-21"], false)).toBe("date");
    expect(inferType("time", ["2020-08-21T10:30:00"], false)).toBe("datetime");
    expect(inferType("title", ["A New Hope"], false)).toBe("text");
    expect(inferType("cast", ["Mark Hamill", "Carrie Fisher"], false)).toBe("list");
  });

  it("lets a remembered type win over the guess", () => {
    expect(fieldsOf(note("year: 1977"), { year: "text" })[0].type).toBe("text");
  });
});

describe("a note's fields", () => {
  it("reads them in the order they were written", () => {
    const fields = fieldsOf(note("title: A New Hope\nyear: 1977\ntags:\n  - journal\n  - draft"));
    expect(fields.map((f) => [f.key, f.type, f.values])).toEqual([
      ["title", "text", ["A New Hope"]],
      ["year", "number", ["1977"]],
      ["tags", "tags", ["journal", "draft"]],
    ]);
  });

  it("is empty for a note with no block", () => {
    expect(fieldsOf("Just text.\n")).toEqual([]);
  });

  it("tells a one-item block list from a one-item text value", () => {
    expect(fieldsOf(note("cast:\n  - Mark Hamill"))[0].type).toBe("list");
    expect(fieldsOf(note("director: George Lucas"))[0].type).toBe("text");
  });
});

describe("writing a value back", () => {
  it("quotes only what has to be quoted", () => {
    expect(yamlValue("A New Hope")).toBe("A New Hope");
    expect(yamlValue("[[Episode IV]]")).toBe('"[[Episode IV]]"');
    expect(yamlValue("1977")).toBe('"1977"');
    expect(yamlValue("true")).toBe('"true"');
    expect(yamlValue("a: b")).toBe('"a: b"');
    expect(yamlValue("2020-08-21")).toBe('"2020-08-21"');
  });

  it("writes each type as Obsidian writes it", () => {
    expect(propertyLines({ key: "year", type: "number", values: ["1977"] })).toEqual(["year: 1977"]);
    expect(propertyLines({ key: "favorite", type: "checkbox", values: ["true"] })).toEqual(["favorite: true"]);
    expect(propertyLines({ key: "favorite", type: "checkbox", values: [] })).toEqual(["favorite:"]);
    expect(propertyLines({ key: "tags", type: "tags", values: ["journal", "draft"] })).toEqual(["tags:", "  - journal", "  - draft"]);
    expect(propertyLines({ key: "link", type: "text", values: ["[[Episode IV]]"] })).toEqual(['link: "[[Episode IV]]"']);
  });
});

describe("editing a note", () => {
  it("replaces a value in place and leaves every other line alone", () => {
    const before = note("title: A New Hope\nyear: 1977");
    const after = setField(before, { key: "year", type: "number", values: ["1980"] });
    expect(after).toBe(note("title: A New Hope\nyear: 1980"));
  });

  it("replaces a whole block list, not just its first item", () => {
    const before = note("tags:\n  - journal\n  - draft\ntitle: x");
    const after = setField(before, { key: "tags", type: "tags", values: ["personal"] });
    expect(after).toBe(note("tags:\n  - personal\ntitle: x"));
  });

  it("adds a new property at the end of the block", () => {
    const after = setField(note("title: A New Hope"), { key: "year", type: "number", values: ["1977"] });
    expect(after).toBe(note("title: A New Hope\nyear: 1977"));
  });

  it("creates the block for a note that has none", () => {
    expect(setField("Body text.\n", { key: "tags", type: "tags", values: ["journal"] })).toBe(
      "---\ntags:\n  - journal\n---\nBody text.\n",
    );
  });

  it("keeps YAML it does not model, rather than dropping it on the floor", () => {
    const before = note("title: A New Hope\nnested:\n  inner: value");
    const after = setField(before, { key: "year", type: "number", values: ["1977"] });
    expect(after).toContain("nested:\n  inner: value");
    expect(after).toContain("year: 1977");
  });

  it("removes a property and its list items", () => {
    const after = removeField(note("tags:\n  - journal\n  - draft\ntitle: x"), "tags");
    expect(after).toBe(note("title: x"));
  });

  it("takes the empty block with the last property", () => {
    expect(removeField(note("title: x"), "title")).toBe("Body text.\n");
  });

  it("leaves the body untouched, byte for byte", () => {
    const body = "First line.\n\n# A heading\n\n- a list\n";
    const after = setField(note("title: x", body), { key: "year", type: "number", values: ["1"] });
    expect(parseFrontmatter(after)?.body).toBe(body);
  });
});

describe("a block that cannot be read", () => {
  it("says none for a note without one", () => {
    expect(frontmatterState("Text.\n")).toBe("none");
  });

  it("says ok for a block of properties", () => {
    expect(frontmatterState(note("title: x"))).toBe("ok");
  });

  it("says unreadable for an opening --- that never closes", () => {
    expect(frontmatterState("---\ntitle: x\n\nBody.\n")).toBe("unreadable");
  });

  it("says unreadable for a block that is not key and value", () => {
    expect(frontmatterState("---\njust some words\n---\nBody.\n")).toBe("unreadable");
  });
});

describe("the property types remembered on the device", () => {
  it("reads no chosen types when nothing is stored, and the stored ones otherwise", () => {
    localStorage.clear();
    expect(readPropertyTypes()).toEqual({});
    writePropertyType("author", "text");
    expect(readPropertyTypes()).toEqual({ author: "text" });
  });

  it("hands back the same object while the stored string has not changed", () => {
    localStorage.clear();
    writePropertyType("due", "date");
    expect(readPropertyTypes()).toBe(readPropertyTypes());
  });

  it("reads a broken record as none, and a write replaces it", () => {
    localStorage.setItem("mindcraft:property-types", "{not json");
    expect(readPropertyTypes()).toEqual({});
    writePropertyType("pages", "number");
    expect(readPropertyTypes()).toEqual({ pages: "number" });
  });

  it("reads no chosen types on the server", () => {
    localStorage.clear();
    writePropertyType("author", "tags");
    expect(readPropertyTypesOnServer()).toEqual({});
  });

  it("tells its subscribers when a type is written, and lets them leave", () => {
    localStorage.clear();
    const heard = vi.fn();
    const stop = subscribePropertyTypes(heard);
    writePropertyType("rating", "number");
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    writePropertyType("rating", "text");
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
