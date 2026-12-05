/** Golden fixtures for the round-trip tests. They are the shapes a person actually writes: Arabic
 *  mixed with English, tables, tasks, code, wiki links with aliases, images, quotes, CRLF line
 *  endings, setext headings, front matter, and the awkward cases (fences holding fence-like text,
 *  escaped pipes, tight table spacing, bidi controls beside Arabic-Indic digits).
 *
 *  `lossless: true` means structure mode reproduces the fixture byte for byte, so its structured
 *  fields really do carry the content. `lossless: false` means the model keeps the block's own source
 *  instead of rebuilding it, because rebuilding would normalise something the person typed; the test
 *  asserts that fallback and names the block. */
export type Fixture = { name: string; markdown: string; lossless: boolean };

const bigNote = (() => {
  const chunk =
    "## قسم\n\nنص عربي مع رقم 2026 وكلمة English.\n\n- بند أول\n- بند ثانٍ\n\n| الاسم | العدد |\n| --- | ---: |\n| أحمد | 12 |\n\n```ts\nconst x = 1;\n```\n\n";
  return `# ملاحظة طويلة\n\n${chunk.repeat(120)}`;
})();

export const FIXTURES: Fixture[] = [
  {
    name: "headings and paragraphs",
    lossless: true,
    markdown: "# عنوان الملاحظة\n\nسطر عربي أول.\nSecond line in English.\n\n## قسم ثانٍ\n\nنص عادي مع **تأكيد** و *مائل*.\n",
  },
  {
    name: "table with alignment",
    lossless: true,
    markdown: "# جدول\n\n| الاسم | العدد | ملاحظة |\n| --- | ---: | :---: |\n| أحمد | 12 | جيد |\n| Sara | 3 | ok |\n",
  },
  {
    name: "lists and tasks",
    lossless: true,
    markdown: "- أول بند\n- ثاني بند\n  - بند متداخل\n\n1. خطوة\n2. خطوة ثانية\n\n- [ ] مهمة غير منجزة\n- [x] مهمة منجزة\n",
  },
  {
    name: "nested lists of more than one kind",
    lossless: true,
    markdown: "1. خطوة أولى\n   - بند فرعي\n     - بند أعمق\n   - بند فرعي ثانٍ\n2. خطوة ثانية\n   * نقطة\n",
  },
  {
    name: "fenced code",
    lossless: true,
    markdown: "# كود\n\n```ts\nexport const x = 1; // تعليق\nconsole.log(\"مرحبا\");\n```\n\n```\nplain fence\n```\n",
  },
  {
    name: "tilde fences",
    lossless: true,
    markdown: "~~~python\nprint(\"مرحبا\")\n~~~\n\n~~~\nplain tilde\n~~~\n",
  },
  {
    name: "code containing fence-like text",
    lossless: true,
    markdown: "````md\n```ts\nconst a = 1;\n```\n````\n",
  },
  {
    name: "indented and unclosed fences",
    lossless: true,
    markdown: "  ```js\n  const a = 1;\n  ```\n\n```sh\necho \"unclosed\"\n",
  },
  {
    name: "wiki links and aliases",
    lossless: true,
    markdown: "انظر [[مشروع جديد]] و [[Reading list|قائمة القراءة]] ثم [[Ideas#Now|أفكار]].\n\n#وسم و #work/projects\n",
  },
  {
    name: "images",
    lossless: true,
    markdown: "# صور\n\n![صورة محلية](attach:abc123)\n\n![remote](https://example.com/a.png)\n\n![with title](https://example.com/b.png \"عنوان\")\n",
  },
  {
    name: "quote and rule",
    lossless: true,
    markdown: "> اقتباس أول\n> سطر ثانٍ\n\n---\n\nبعد الفاصل.\n",
  },
  {
    name: "quote with a blank quoted line and varying prefixes",
    lossless: true,
    markdown: "> سطر\n>\n>سطر بلا مسافة\n>  مسافتان\n",
  },
  {
    name: "setext headings",
    lossless: true,
    markdown: "عنوان رئيسي\n===========\n\nنص.\n\nعنوان فرعي\n-----------\n\nنص ثانٍ.\n",
  },
  {
    name: "front matter",
    lossless: true,
    markdown: "---\ntitle: ملاحظة\ntags: [عمل, ideas]\n---\n\n# بعد المقدمة\n\nنص.\n",
  },
  {
    name: "table with escaped pipes",
    lossless: true,
    markdown: "| الأمر | الشرح |\n| --- | --- |\n| `a \\| b` | أو |\n",
  },
  {
    name: "table without outer pipes",
    lossless: true,
    markdown: "الاسم | العدد\n--- | ---:\nأحمد | 12\nSara | 3\n",
  },
  {
    name: "table with tight spacing keeps its source",
    lossless: false,
    markdown: "|a|b|\n|-|-|\n|1|2|\n",
  },
  {
    name: "CRLF line endings",
    lossless: true,
    markdown: "# عنوان\r\n\r\nسطر أول\r\nسطر ثانٍ\r\n\r\n- بند\r\n",
  },
  {
    name: "bidi controls with Arabic-Indic digits in a table and code",
    lossless: true,
    markdown: "| \u202Bالاسم\u202C | \u202Acode\u202C |\n| --- | --- |\n| أحمد | \u2066abc\u2069 |\n| ١٢٣ | ٤٥٦ |\n\n```\n\u202Bconst س = ١٢٣;\u202C\n```\n",
  },
  {
    name: "mixed rtl paragraph",
    lossless: true,
    markdown: "هذا نص عربي فيه رقم 2026 وكلمة English وأخرى MindCraft، وينتهي بعلامة.\n",
  },
  {
    name: "unsupported html block",
    lossless: true,
    markdown: "<div class=\"x\">\n  <span>محتوى</span>\n</div>\n\nبعد الكتلة.\n",
  },
  {
    name: "trailing blank lines and no final newline",
    lossless: true,
    markdown: "# عنوان\n\nنص بلا سطر جديد في النهاية",
  },
  { name: "empty note", lossless: true, markdown: "" },
  { name: "large note", lossless: true, markdown: bigNote },
];
