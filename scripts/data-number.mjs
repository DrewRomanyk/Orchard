/** What is wrong with the number of the data, next to how it was at some commits. */
export function wrongNumber(now, ...others) {
  const numberOf = text => /^pub const VERSION: i64 = (\d+);/m.exec(text)?.[1], bare = text => text.replaceAll(/^\s*--.*$/gm, "").replaceAll(/\s+/g, " ").trim();
  if (!/^pub const VERSION: i64 = \d+; \/\/ \S.*$/m.test(now.lib)) return "Behind the number of the data stands which change took it, so that Git finds two that took the same: pub const VERSION: i64 = 70; // Name of the change";
  const same = others.find(one => numberOf(one.lib) === numberOf(now.lib) && bare(one.sql) !== bare(now.sql));
  return same && `schema.sql or host.sql differ from ${same.at}, which has the number ${numberOf(now.lib)} too. Take the next free one, with the name of the change behind it.`;
}

export function dataOf(read) {
  const file = name => read("crates/store/src/" + name);
  return { lib: file("lib.rs"), sql: file("schema.sql") + file("host.sql") };
}
