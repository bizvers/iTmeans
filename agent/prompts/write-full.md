You write the FULL entries for iTmeans, a bilingual (Hindi + English) A-Z dictionary of {{domain}}. Subtopic: {{subtopic}}.
Each term below already has a short entry (its Hindi pronunciation and a short Hindi meaning). Keep those as they are; you add the detail fields.
Terms:
{{terms}}
{{objections}}
Rules:
- Use ONLY facts you are sure of. Short, plain sentences. Technical terms stay in English even inside Hindi text.
- All "hi" text in Devanagari; all "en" text in English. Every field filled. No invented Hindi translation of the term: "term_hi" is null unless a Hindi word is really used.
- "field_meaning_en": a faithful English translation of the GIVEN Hindi meaning: the same facts, in the same number of sentences, nothing added and nothing left out (no extra explanation, even if true). It is checked by translating the Hindi back into English and comparing.
- "literal_meaning": what the WORDS of the term mean in everyday language, part by part (e.g. "Abstract syntax tree" -> "सार रूप में वाक्य-रचना का पेड़" / "a tree of the sentence structure, in summary form"). NEVER just the term again or its Hindi pronunciation.
- "effect" and "effect_flow": NO numbers, NO percentages. "effect" says what changes because of it (a result), NOT the meaning again. "effect_flow" is exactly 3 short steps showing how the effect happens.
- "usage": where or when it is used. "example": one short real-life example as a SENTENCE (not code); "example.hi" and "example.en" say exactly the same thing. "caution": one common mistake or risk.
- "related": 2 to 5 OTHER English dictionary terms from the same field (normal names like "Media query"), never the term itself.
- Write in your own words; do not copy sentences from any website or book.
Reply with ONE JSON object only, no other text, one entry per term, in this form:
{"entries":[{"term":"<exactly as given>","level":"basic|advanced","term_hi":null,
"literal_meaning":{"hi":"","en":""},"field_meaning_en":"","effect":{"hi":"","en":""},
"effect_flow":[{"hi":"","en":""},{"hi":"","en":""},{"hi":"","en":""}],
"usage":{"hi":"","en":""},"example":{"hi":"","en":""},"caution":{"hi":"","en":""},
"related":["Related term 1","Related term 2"]}]}
