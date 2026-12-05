/** Golden fixtures for the round-trip tests. They are the shapes a person actually writes: Arabic
 *  mixed with English, tables, tasks, code, wiki links with aliases, images, quotes. Every fixture is
 *  written in the canonical spacing the model renders, so both serialization modes must reproduce it
 *  byte for byte. */
export type Fixture = { name: string; markdown: string };

export const FIXTURES: Fixture[] = [
  {
    name: "headings and paragraphs",
    markdown: "# عنوان الملاحظة\n\nسطر عربي أول.\nSecond line in English.\n\n## قسم ثانٍ\n\nنص عادي مع **تأكيد** و *مائل*.\n",
  },
  {
    name: "table with alignment",
    markdown: "# جدول\n\n| الاسم | العدد | ملاحظة |\n| --- | ---: | :---: |\n| أحمد | 12 | جيد |\n| Sara | 3 | ok |\n",
  },
  {
    name: "lists and tasks",
    markdown: "- أول بند\n- ثاني بند\n  - بند متداخل\n\n1. خطوة\n2. خطوة ثانية\n\n- [ ] مهمة غير منجزة\n- [x] مهمة منجزة\n",
  },
  {
    name: "fenced code",
    markdown: "# كود\n\n```ts\nexport const x = 1; // تعليق\nconsole.log(\"مرحبا\");\n```\n\n```\nplain fence\n```\n",
  },
  {
    name: "wiki links and aliases",
    markdown: "انظر [[مشروع جديد]] و [[Reading list|قائمة القراءة]] ثم [[Ideas#Now|أفكار]].\n\n#وسم و #work/projects\n",
  },
  {
    name: "images",
    markdown: "# صور\n\n![صورة محلية](attach:abc123)\n\n![remote](https://example.com/a.png)\n",
  },
  {
    name: "quote and rule",
    markdown: "> اقتباس أول\n> سطر ثانٍ\n\n---\n\nبعد الفاصل.\n",
  },
  {
    name: "mixed rtl paragraph",
    markdown: "هذا نص عربي فيه رقم 2026 وكلمة English وأخرى MindCraft، وينتهي بعلامة.\n",
  },
  {
    name: "unsupported html block",
    markdown: "<div class=\"x\">\n  <span>محتوى</span>\n</div>\n\nبعد الكتلة.\n",
  },
  {
    name: "trailing blank lines and no final newline",
    markdown: "# عنوان\n\nنص بلا سطر جديد في النهاية",
  },
  {
    name: "empty note",
    markdown: "",
  },
];
