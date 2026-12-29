// Merges finished pull requests into main, each by itself:
//
//   node scripts/merge.mjs status            how main stands, and each open pull request: what it conflicts with, how its check ended, what makes it strict
//   node scripts/merge.mjs status <number>   only that one. Whoever wrote a review sees there if its second line asks for more than the files do
//   node scripts/merge.mjs merge <number>    merges it if its quick check is green on exactly its last commit, a review says that nothing is open,
//                                            and it does not conflict. If main is red for more than an hour, or a guarding test failed there and
//                                            failed-once.mjs does not let that pass, only with --repairs "<how this repairs it>"
//   node scripts/merge.mjs mac <number>      on a Mac: runs the Mac's part of its last commit and writes that down there. `mac main` does it for main,
//                                            and `mac <commit>` for an older state of main, so that a demo need not be the newest one
//   node scripts/merge.mjs chance <commit>   opens or renews the issue of each test that failed by chance there, `chance main` for main
//
// A review is a comment at the pull request, and whoever read it puts these two lines first. The second one answers whether the change
// alters what may start, who may do what or how data is kept:
//
//   Review at <the whole ID of the commit> by <who>: nothing open
//   Strict: no
//
// Of a strict change, see strict.mjs, the first one begins with "Strict review", and the second can add areas and take none away. It has nothing
// but "no" or these areas, and the reasons stand below it, because each area that it names counts, also behind a "no". A review
// still counts if after its commit only main was merged in, without a conflict. Any other last words than "nothing open" stop the merge,
// until the same reader says "nothing open" of that commit or a later one. So does every other comment of somebody who may write here,
// because it may say no in words that no script knows. One that says nothing against the merge begins with "Answer".
//
// The Mac's part goes on counting like a review, unless somebody pushed over the branch. Then it has to be of the last commit. Once a test
// failed there, that commit stays red, whatever a second run says, and the change merges only after a later one passed. A run that broke by itself is no result and may run again.
//
// It judges by the scripts of main, so run it in a copy that stands there. docs/decisions/005-join.md has the reasons.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHANCE, overdue, putDown, readIssues } from "./chance-issues.mjs";
import { failedGuard, lookAt, unremembered, whatCloses } from "./failed-once.mjs";
import { testsOf } from "./github/logs.mjs";
import { AREAS, changesOf, saidStrict, strictLines, toGuard, whyStrict } from "./strict.mjs";
import { ORIGINS, TRUNK } from "./trunk.mjs";
import { coveredBy, failedByThemselves, failedSoFar, failedTests, HIDDEN, last, lastLinux, ofFailed, ONLY_BY_CHANCE, PASSED_THE_WHOLE, QUICK, read, WHOLES, whyFailed } from "./what-ran.mjs";

const root = fileURLToPath(new URL("../", import.meta.url)), cache = join(homedir(), ".cache/orchard");
/** So long others may still merge while main is red. */
const PATIENCE = 60;
const MACS = "the Mac's part";
/** What somebody reads who would otherwise let it run once more. */
const HELPS = "What helps is a new commit with the repair, and not another run of this one.";
const short = sha => sha.slice(0, 7);

class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

const ask = (command, args) => execFileSync(command, args, { cwd: root, encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();
const gh = (...args) => ask("gh", args);
const git = (...args) => ask("git", args);
/** Over HTTPS, also in a copy that was made over SSH, which hung on Athena several times (2026-12). */
const HTTPS = ["git@github.com:", "ssh://git@github.com/"].flatMap(ssh => ["-c", `url.https://github.com/.insteadOf=${ssh}`]);
const remote = (...args) => git(...HTTPS, "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...args);
/** GitHub does not always answer. Only for what may happen twice. */
function again(what, more = 2) {
  try {
    return what();
  } catch (error) {
    if (more === 0) throw error;
    return again(what, more - 1);
  }
}

/** What a branch is at GitHub now, which its pull request sometimes learns later. Git also names each branch whose name only ends like that, as `a/<the whole name>` does. */
const headOf = branch => again(() => remote("ls-remote", "origin", `refs/heads/${branch}`)).split("\n").map(line => line.split("\t")).find(([, name]) => name === `refs/heads/${branch}`)?.[0] ?? "";
const fetch = (...shas) => again(() => remote("fetch", "--quiet", "origin", `+refs/heads/${TRUNK}:${ORIGINS}`, ...shas));
/** All that was ever said of a commit, the newest first. GitHub gives a hundred at once, and a no may stand behind them. */
function statusesOf(commit) {
  for (let all = [], page = 1; ; page++) {
    const some = JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/statuses?per_page=100&page=${page}`)));
    all.push(...some);
    if (some.length < 100) return all;
  }
}

/** The tree of both together, or the files that conflict. */
function joined(one, other) {
  try {
    return { tree: git("merge-tree", "--write-tree", "--name-only", "--no-messages", one, other) };
  } catch (error) {
    if (error.status !== 1) throw error;
    return { files: error.stdout.trim().split("\n").slice(1) };
  }
}
function isBefore(one, other) {
  try {
    git("merge-base", "--is-ancestor", one, other);
    return true;
  } catch (error) {
    // 128: nobody here has such a commit, so it is in no branch that was fetched.
    if (error.status !== 1 && error.status !== 128) throw error;
    return false;
  }
}

/** The last commits of `main`, the newest first, with all that was said of each, and what of that is about the whole. */
function trunkSoFar() {
  const commits = git("rev-list", "--first-parent", "-n", "50", ORIGINS).split("\n"), asked = new Map();
  const all = at => asked.get(at) ?? asked.set(at, statusesOf(at)).get(at);
  return { commits, all, wholesOf: at => all(at).filter(one => one.state !== "success" || one.description.startsWith(PASSED_THE_WHOLE)) };
}
const endsRed = status => status.state === "success" || status.description.startsWith(ONLY_BY_CHANCE);

/**
 * Since when `main` is really red, with the commit that began it, the longest first. Two run the whole of it: a computer of the owner and those
 * of GitHub. Each finds faults that the other does not, so only its own later pass ends what it said. A run that was cut ends nothing.
 */
function redTrunk({ commits, wholesOf } = trunkSoFar()) {
  let isKnown = false;
  const reds = WHOLES.map((context) => {
    let red;
    const all = [];
    for (const at of commits) {
      const its = wholesOf(at), status = lastLinux(its, context);
      if (!status) continue;
      isKnown = true;
      if (endsRed(status)) break;
      all.push({ at, status });
      const first = its.filter(one => one.context === context && one.state === "failure").at(-1);
      red = { at, context, says: status.description, minutes: Math.floor((Date.now() - Date.parse(first.created_at)) / 60_000) };
    }
    // A guarding test that failed again when it was tried closes at once. After the hour nothing hangs on that any more.
    if (red) red.isClosed = red.minutes > PATIENCE || all.some(({ at, status }) => failedGuard(testsOf(gh, status, at), file => textAt(at, file)));
    return red;
  });
  if (!isKnown) console.log(`Nobody knows whether ${TRUNK} is red: none of its last 50 commits has a result.`);
  return reds.filter(Boolean).toSorted((one, other) => other.minutes - one.minutes);
}
/** What a file said at a commit, or nothing if it was not there. */
function textAt(commit, file) {
  try {
    return git("show", `${commit}:${file}`);
  } catch {
    return undefined;
  }
}
/** The strict reviews of a merged pull request that found nothing open and counted when it merged. */
function strictYes(number) {
  const { comments, reviews, mergedAt, headRefOid: head } = JSON.parse(gh("pr", "view", String(number), "--json", "comments,reviews,mergedAt,headRefOid"));
  // An edited one can say something else than it did then.
  const before = some => some.filter(one => !one.includesCreatedEdit && Date.parse(one.createdAt ?? one.submittedAt) <= Date.parse(mergedAt));
  return reviewsIn({ comments: before(comments), reviews: before(reviews) }).filter(one => one.isGood && one.isStrict && isOnlyMerged(one.commit, head)).map(one => one.body);
}
/** The guarding tests that failed once in a whole run of `main` and close it, see failed-once.mjs. */
const split = all => ({ closed: all.filter(one => !one.isOpen), todo: all.filter(one => one.isOpen) }), lookFor = ({ all }) => lookAt({ gh, git, isBefore, statusesOf: all, strictYes, textAt }), closedBy = so => split(whatCloses(lookFor(so)));
const sayRed = reds => reds.map(red => `${TRUNK} is red for ${red.minutes} minutes, since ${short(red.at)}${red.context === "Linux" ? "" : ", on GitHub's computers"}: ${red.says}`).join("\n");
const sayClosed = closed => closed.map(({ key, at, why }) => !at ? `${TRUNK} is closed, because ${why}` : `${TRUNK} is closed, because ${key ? `this test guards something and failed at ${short(at)}: ${harmless(key)}` : `nobody can read which test failed once at ${short(at)}`}. ${why[0].toUpperCase()}${harmless(why.slice(1))}`).join("\n");
/** Of a failure that closes nothing as long as its repeats pass. */
const sayToDo = todo => todo.map(({ key, at, why }) => `To do, although ${TRUNK} stays open: this test guards something and failed once at ${short(at)}, and passed on the other computer: ${harmless(key)}. ${why[0].toUpperCase()}${harmless(why.slice(1))}`).join("\n");
const sayBoth = (reds, closed) => [sayRed(reds), sayClosed(closed)].filter(Boolean).join("\n");

const FIRST = /^(strict )?review at ([0-9a-f]{40}) by ([^:]+): *(.+?)[ .]*$/i;
/** All that was said at a pull request by those who may write to the repository, the oldest first. Nobody else can say yes. */
const saidAt = ({ comments, reviews }) => [...comments, ...reviews].filter(one => ["OWNER", "MEMBER", "COLLABORATOR"].includes(one.authorAssociation))
  .map(one => ({ ...one, at: Date.parse(one.createdAt ?? one.submittedAt), body: one.body.replaceAll("\r", "").replace(/^(\s*\n)+/, "").trimEnd() })).toSorted((a, b) => a.at - b.at);
const asReview = (line, body) => {
  const [, kind, commit, by, found] = FIRST.exec(line) ?? [];
  return commit && { isStrict: Boolean(kind), commit: commit.toLowerCase(), by: by.trim(), isGood: found.toLowerCase() === "nothing open", found, body };
};
/**
 * The reviews among them. A yes has to be the first line, and a no counts wherever it stands. Whatever else somebody wrote may be a no
 * in other words, so it has no `commit`, unless it begins with "Answer", or as this script does. No list of words can tell which is one. What
 * somebody quotes was said elsewhere, and what they dismissed at GitHub is none.
 */
const reviewsIn = pull => saidAt(pull).filter(one => one.state !== "DISMISSED").flatMap(({ body }) => {
  const own = body.split("\n").filter(line => !/^\s*>/.test(line)), text = own.join("\n"), raw = own.filter(line => line.trim());
  const [first = "", ...others] = raw.map(line => line.replaceAll(/[*_`]+/g, "").replace(/^[^\p{L}\p{N}]+/u, "").trim()).filter(Boolean), begins = asReview(first, text);
  const no = others.map(line => asReview(line, text)).filter(one => one && !one.isGood);
  if (begins && !(begins.isGood && /^(\s*(```|~~~)| {4}|\t)/.test(raw[0]))) return [begins, ...no];
  if (no.length > 0) return no;
  return raw.length > 0 && !new RegExp(`^(answer(s|ed)?|${TRUNK} is (red for|closed))\\b`, "i").test(first) ? [{ line: first || raw[0] }] : [];
});
/** Those with something open that nobody took back: only the same reader does, of the same commit or a later one, and as strictly. */
const openIn = (reviews, head) => reviews.filter((bad, at) => !bad.isGood && !reviews.slice(at + 1).some(one => one.isGood && one.by.toLowerCase() === bad.by.toLowerCase() && (one.isStrict || !bad.isStrict)
  && (isBefore(bad.commit, one.commit) || isBefore(one.commit, head) && !isBefore(bad.commit, head))));

/** This commit, then each one before it after which nothing came but `main`, merged as Git does it by itself. What somebody found at one of them goes on counting. */
function* onlyMerged(head) {
  for (let at = head; ;) {
    yield at;
    const [tree, ...parents] = git("show", "--no-patch", "--format=%T %P", at).split(" ");
    if (parents.length !== 2 || !isBefore(parents[1], ORIGINS) || joined(...parents).tree !== tree) return;
    [at] = parents;
  }
}
const isOnlyMerged = (commit, head) => onlyMerged(head).some(at => at === commit);
const TAKEN_OUT = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){timelineItems(first:100,itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT,HEAD_REF_DELETED_EVENT]){pageInfo{hasNextPage} nodes{... on HeadRefForcePushedEvent{beforeCommit{oid}}}}}}}";
/** The commits that somebody pushed over, each the last one of the branch until then. `isAll` is false if GitHub does not say so of every one. */
function takenOut(number) {
  try {
    const { nodes, pageInfo } = JSON.parse(gh("api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-F", `number=${number}`, "-f", `query=${TAKEN_OUT}`)).data.repository.pullRequest.timelineItems;
    const tips = [...new Set(nodes.map(one => one.beforeCommit?.oid).filter(Boolean))];
    if (tips.length > 0) fetch(...tips);
    return { tips, isAll: !pageInfo.hasNextPage && nodes.every(one => one.beforeCommit?.oid), isUntouched: nodes.length === 0 };
  } catch {
    return { tips: [], isAll: false, isUntouched: false };
  }
}
/** What a Mac says of a commit, by all its statuses. One red counts more than any green, before it or after it, or a second try would hide it. */
function macOf(statuses) {
  const its = statuses.filter(one => one.context === "Mac" && one.state !== "pending");
  return its.find(one => one.state === "failure") ?? its[0];
}
/**
 * What a Mac last said of the change, and at which commit. A red one at any commit of its own counts until a later one passed, whatever came
 * between them, or whoever repairs a remark of a review would lose it. The same holds for one that somebody pushed over, and there only a yes
 * at the last commit is surely later. `canMiss` says that a red one may stand where GitHub shows nothing. A yes from before `main` was
 * merged in counts only if nobody ever pushed over the branch.
 */
function macsLast(number, head) {
  const asked = new Map(), saidOf = at => asked.get(at) ?? asked.set(at, macOf(statusesOf(at)) ?? {}).get(at), passed = [];
  const redIn = (...which) => git("rev-list", "--topo-order", ...which, `^${ORIGINS}`).split("\n").filter(Boolean).find((at) => {
    if (passed.some(later => isBefore(at, later))) return false;
    if (saidOf(at).state === "success") passed.push(at);
    return saidOf(at).state === "failure";
  });
  const red = redIn(head);
  if (red) return { ...saidOf(red), at: red };
  if (saidOf(head).state === "success") return { ...saidOf(head), at: head };
  const { tips, isAll, isUntouched } = takenOut(number), gone = tips.length > 0 && redIn(...tips, `^${head}`);
  if (gone) return { ...saidOf(gone), at: gone };
  const at = onlyMerged(head).find(at => saidOf(at).state);
  return { ...at && (saidOf(at).state !== "success" || isUntouched) && { ...saidOf(at), at }, canMiss: !isAll };
}

const FIELDS = "number,title,state,isDraft,baseRefName,headRefName,headRefOid,body,comments,reviews";
/**
 * The areas that make a pull request strict, by its files, its text or what somebody said there, those of them whose guards have to run, and
 * the lines that ask for more than the files do. For scripts alone no guard runs, so a line asks for more there as well.
 */
function strictnessOf(pull) {
  const why = whyStrict(changesOf(root, git("merge-base", ORIGINS, pull.headRefOid), pull.headRefOid));
  const texts = [{ body: pull.body, where: "its text" }, ...saidAt(pull).map(({ body, url }) => ({ body, where: url ?? "a review at GitHub" }))], asked = saidStrict(...texts.map(one => one.body));
  const byFiles = toGuard(why, []), said = texts.flatMap(({ body, where }) => strictLines(body).map(one => ({ ...one, where, more: one.areas.filter(area => !byFiles.includes(area)) }))).filter(one => one.more.length > 0);
  return { areas: AREAS.filter(one => why[one].length > 0 || asked.includes(one)), guarded: toGuard(why, asked), said };
}
/** Without a character that steers a terminal or turns the direction of a text. Anybody can open a pull request of a public repository, and give it any words. */
const harmless = said => said.replaceAll(/[\p{C}\p{Zl}\p{Zp}]/gu, one => `\\u{${one.codePointAt(0).toString(16)}}`);
/** How a line was read. */
const sayRead = ({ line, areas, where }) => `"${harmless(line.length > 200 ? `${line.slice(0, 200)}…` : line)}" in ${where} counts as ${and(areas)}.`;
/** Each line once, and of many only the first ones. */
function sayAllRead(said) {
  const all = [...new Set(said.map(sayRead))];
  return [...all.slice(0, 5), ...all.length > 5 ? [`There are ${all.length - 5} more such lines.`] : []];
}
const PLAIN = 'Each area that such a line names counts, also behind a "no", and after anything else a word that no script knows counts as all three. If that was not meant, whoever wrote it leaves nothing but "no" or the areas that the change alters in this line, and puts the reasons below it.';
/** The same for a refusal: only what may not have been meant. */
const sayUnclear = said => said.some(one => !one.isPlain) ? ` ${[...sayAllRead(said.filter(one => !one.isPlain)), PLAIN].join(" ")}` : "";
/** What GitHub says about something here, or nothing if it does not answer that. */
function told(what) {
  try {
    return JSON.parse(gh("api", `repos/{owner}/{repo}/${what}`)) ?? {};
  } catch {
    return {};
  }
}
/**
 * The last commit of an open pull request that comes from this repository and from somebody who may write to it. `mac` runs that code on
 * somebody's own computer, and of a public repository everybody can open one. Whatever GitHub does not say is a no. Ask before anything is fetched.
 */
function commitFromHere(number) {
  const { state, user, head, base } = told(`pulls/${number}`), here = base?.repo?.id, by = user?.login;
  if (state !== "open") refuse(`#${number} is ${state ? "not open" : "not known: GitHub does not say what it is"}.`);
  if (!Number.isInteger(here) || head?.repo?.id !== here) refuse(`#${number} comes from ${head?.repo?.full_name ?? "a repository that GitHub does not name"}, so its code neither runs nor merges here. Somebody who may write here can read it and bring it on a branch of their own.`);
  if (!by || !["admin", "write"].includes(told(`collaborators/${encodeURIComponent(by)}/permission`).permission)) refuse(`#${number} was opened by ${by ?? "somebody whom GitHub does not name"}, and GitHub does not say that they may write here, so its code neither runs nor merges here.`);
  if (!/^[0-9a-f]{40}$/.test(head.sha ?? "")) refuse(`GitHub does not say which commit #${number} is at.`);
  return head.sha;
}
const and = some => some.length < 2 ? some.join("") : `${some.slice(0, -1).join(", ")} and ${some.at(-1)}`;

function merge(number, flag, how) {
  if (!/^\d+$/.test(number ?? "") || flag !== undefined && !(flag === "--repairs" && how?.trim())) refuse(`Name the number of a pull request, and after it at most --repairs "<how this repairs ${TRUNK}>".`);
  const look = () => JSON.parse(gh("pr", "view", number, "--json", FIELDS)), pull = look(), { state, isDraft, baseRefName, headRefName, headRefOid: head } = pull;
  if (state !== "OPEN" || isDraft) refuse(`#${number} is ${state !== "OPEN" ? state.toLowerCase() : "a draft"}.`);
  const from = commitFromHere(number);
  if (baseRefName !== TRUNK) refuse(`#${number} goes into ${baseRefName}, and this only merges into ${TRUNK}.`);
  if (from !== head || headOf(headRefName) !== head) refuse(`${headRefName} has moved on from ${short(head)}. If somebody just pushed, try again in a minute.`);
  fetch(head);
  if (git("diff", "--name-only", ORIGINS, "--", "scripts")) refuse(`The scripts of this copy are not those of ${TRUNK}. Run this in a copy that stands at origin/${TRUNK}.`);
  // One from another repository never merges here, so it must not hold up the branch on which somebody brought its work, or any other.
  const others = JSON.parse(gh("pr", "list", "--state", "open", "--limit", "200", "--json", "number,headRefOid,isCrossRepository")).filter(one => one.isCrossRepository !== true && one.number !== Number(number) && isBefore(one.headRefOid, head) && !isBefore(one.headRefOid, ORIGINS));
  if (others.length > 0) refuse(`#${number} has all of ${and(others.map(one => `#${one.number}`))} in it, which would merge with it unasked. That has to merge first, or be closed.`);
  const { files } = joined(ORIGINS, head);
  if (files) refuse(`#${number} conflicts with ${TRUNK} in ${files.join(", ")}. Only then its branch has to take in ${TRUNK}.`);

  const statuses = statusesOf(head), check = lastLinux(statuses);
  if (!check) refuse(`Nobody has checked #${number} at ${short(head)}. This asks for it: gh pr edit ${number} --add-label check`);
  if (check.state !== "success" || !check.description.startsWith(`Passed ${QUICK}`) && !check.description.startsWith(PASSED_THE_WHOLE)) refuse(`The quick check of #${number} at ${short(head)} is not green: ${check.description}`);
  const { areas, guarded, said } = strictnessOf(pull), missing = guarded.filter(one => !coveredBy(check).includes(one));
  if (missing.length > 0) refuse(`#${number} is strict, and its check did not run all that guards ${and(missing)}. Put the line "Strict: ${guarded.join(", ")}" into its text, then take the label "check" off and put it on again. A branch that is older than this rule takes in ${TRUNK} first.${sayUnclear(said)}`);
  const reviews = reviewsIn(pull), unread = reviews.find(one => !one.commit), known = reviews.filter(one => one.commit), [open] = openIn(known, head);
  if (unread) refuse(`#${number} has a comment that is no review a script can read, so it may say no: "${unread.line.slice(0, 100)}". Whoever wrote it writes it as the top of merge.mjs says, or begins it with "Answer" if it says nothing against the merge.`);
  const no = [...new Map(pull.reviews.filter(one => ["APPROVED", "CHANGES_REQUESTED"].includes(one.state)).toSorted((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt)).map(one => [one.author?.login, one])).values()].find(one => one.state === "CHANGES_REQUESTED");
  if (no) refuse(`${no.author?.login} asked for changes of #${number} at GitHub. Only they take that back, or somebody dismisses it there.`);
  if (open) refuse(`A review of #${number} by ${open.by} does not say "nothing open": ${open.found}. The same reader has to say that of ${short(open.commit)} or a later commit.`);
  const wanted = areas.length > 0 ? "strict review" : "review", its = known.filter(one => one.isGood && (one.isStrict || areas.length === 0));
  if (its.length === 0) refuse(`#${number} has no ${wanted}${areas.length > 0 ? `, which a change of ${and(areas)} needs` : ""}. The top of merge.mjs says how one is written.${sayUnclear(said)}`);
  const review = its.findLast(one => isBefore(one.commit, head) && isOnlyMerged(one.commit, head));
  if (!review) refuse(`The last ${wanted} of #${number} read ${short(its.at(-1).commit)}, and more than ${TRUNK} came after that. Somebody has to read ${short(head)}.`);
  if (!/^[ *_`]*Strict[*_`]*:[*_` ]*\w/im.test(review.body)) refuse(`The review of #${number} by ${review.by} has no line "Strict: no" or "Strict: data, rights, start", so nobody answered whether it alters what may start, who may do what or how data is kept.`);
  // Not every change needs the Mac's part, but none merges with a red one.
  const mac = macsLast(number, head);
  if (mac.state === "failure") refuse(`#${number} is red on a Mac, because the Mac's part did not pass at ${short(mac.at)}: ${mac.description}. ${mac.at === head ? HELPS : `Only a pass at a later commit takes that back. On a Mac: node scripts/merge.mjs mac ${number}`}`);
  if (areas.includes("start") && !(mac.state === "success" && mac.description.startsWith(`Passed ${MACS}:`))) refuse(`#${number} can alter how an agent starts, and ${mac.state ? `the Mac's part did not pass at ${short(mac.at)}: ${mac.description}` : `no Mac ran its part at ${short(head)}`}.${sayUnclear(said.filter(one => one.more.includes("start")))} On a Mac: node scripts/merge.mjs mac ${number}`);
  if (mac.canMiss) refuse(`Somebody took commits out of #${number}, or GitHub does not answer whether they did, so the Mac's part may be red at one that nobody sees here. If trying again does not help, a pass at ${short(head)} does. On a Mac: node scripts/merge.mjs mac ${number}`);

  const so = trunkSoFar(), reds = redTrunk(so), { closed, todo } = closedBy(so), isRed = reds.length + closed.length > 0, says = sayBoth(reds, closed);
  if (!how && (closed.length > 0 || reds.some(red => red.isClosed))) refuse(`${says}. ${closed.length === 0 && reds.every(red => red.minutes > PATIENCE || !red.isClosed) ? `After ${PATIENCE} only` : "Until that is over only"} a repair merges. If this is one: merge ${number} --repairs "<how>"`);
  const without = how && [...reds, ...closed].find(red => red.at && !isBefore(red.at, head));
  if (without) refuse(`#${number} does not contain ${short(without.at)}, where ${TRUNK} became red, so its check says nothing about that. Take in ${TRUNK}.`);

  const since = git("rev-list", "--count", "--no-merges", `${head}..${ORIGINS}`);
  console.log(`${check.description}\nReview by ${review.by} at ${short(review.commit)}${areas.length > 0 ? `, strict for ${and(areas)}` : ""}.${mac.state === "success" && mac.at !== head ? ` The Mac's part passed at ${short(mac.at)}, and only ${TRUNK} came after that.` : ""}${since === "0" ? "" : ` ${TRUNK} got ${since} commits meanwhile, which nobody tested together with this.`}${isRed ? `\n${says}` : ""}${todo.length > 0 ? `\n${sayToDo(todo)}` : ""}`);
  if (isRed && how) gh("pr", "comment", number, "--body", `${says}. This merges all the same, because it repairs that, says whoever merges: ${how}`);
  gh("pr", "merge", number, "--merge", "--match-head-commit", head);
  if (look().state !== "MERGED") refuse(`GitHub took the order, but #${number} is not merged yet. Look there.`);
  console.log(`#${number} is merged at ${short(head)}. GitHub now checks the whole of ${TRUNK}.`);
}

/** How `main` stands. */
function sayTrunk() {
  const so = trunkSoFar(), { commits, all, wholesOf } = so;
  const played = commits.find(at => ["success", "failure"].includes(macOf(all(at))?.state)), itsMac = played && macOf(all(played));
  if (itsMac?.state === "failure") console.log(`${TRUNK} IS RED ON A MAC since ${short(played)} or before: ${itsMac.description}\nThat stops no merge by itself. If one of these tests guards something, let nothing merge but its repair.\n`);
  const reds = redTrunk(so), its = lookFor(so), { closed, todo } = split(whatCloses(its));
  const good = commits.find((at, nth) => {
    // One of both is enough, but not beside a red of the other. That can be from an earlier commit, if the other has not passed since.
    const has = WHOLES.some(context => lastLinux(wholesOf(at), context)?.state === "success"), isRed = (context) => {
      const from = commits.slice(nth).find(one => lastLinux(wholesOf(one), context));
      return from && !(from === at ? lastLinux(wholesOf(at), context).state === "success" : endsRed(lastLinux(wholesOf(from), context)));
    };
    return has && !WHOLES.some(isRed) && macOf(all(at))?.state === "success";
  });
  console.log(sayBoth(reds, closed) || `${TRUNK} is not red.`);
  if (closed.length > 0 || reds.some(red => red.isClosed)) console.log("Only a repair merges now.");
  if (todo.length > 0) console.log(sayToDo(todo));
  for (const [at, some] of Map.groupBy(unremembered(its), one => one.commit)) console.log(`No issue remembers yet what failed by chance at ${short(at)}: ${some.map(one => harmless(one.name)).join(", ")}. This opens or renews it: node scripts/merge.mjs chance ${at}`);
  console.log(good ? `The newest commit of ${TRUNK} that passed everything, also the Mac's part: ${good}` : `None of the last 50 commits of ${TRUNK} has passed everything, with the Mac's part.`);
}

function status(number) {
  if (number !== undefined && !/^\d+$/.test(number)) refuse("Name the number of a pull request, or none for all.");
  const pulls = JSON.parse(gh("pr", "list", "--state", "open", "--base", TRUNK, "--limit", "200", "--json", FIELDS)).filter(one => number === undefined || one.number === Number(number));
  if (number !== undefined && pulls.length === 0) refuse(`#${number} is no open pull request into ${TRUNK}.`);
  fetch(...pulls.map(one => one.headRefOid));
  if (number === undefined) sayTrunk();
  for (const pull of pulls) {
    const { files } = joined(ORIGINS, pull.headRefOid), { areas, said } = strictnessOf(pull), statuses = statusesOf(pull.headRefOid);
    // For all of them only the last commit, or this would ask GitHub hundreds of times.
    const mac = number === undefined ? { ...macOf(statuses), at: pull.headRefOid } : macsLast(number, pull.headRefOid);
    console.log(`\n#${pull.number} ${harmless(pull.title)}${pull.isDraft ? " (draft)" : ""}\n  ${short(pull.headRefOid)}: ${lastLinux(statuses)?.description ?? "not checked"}${mac.state === "failure" ? `\n  red on a Mac at ${short(mac.at)}: ${mac.description}` : ""}`
      + `${areas.length > 0 ? `\n  strict: ${areas.join(", ")}` : ""}${[...sayAllRead(said), ...said.some(one => !one.isPlain) ? [PLAIN] : []].map(one => `\n    ${one}`).join("")}${files ? `\n  conflicts with ${TRUNK} in ${files.join(", ")}` : ""}`);
  }
}

/**
 * All that a check gets of the environment of whoever starts it, beside what `mac` sets itself: who and where they are, and where the tools keep their things.
 * A list of what it does not get would miss the next token, or the socket of an agent that holds keys.
 */
const HANDED_ON = ["HOME", "USER", "LOGNAME", "SHELL", "PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "DEVELOPER_DIR", "SDKROOT", "CARGO_HOME", "RUSTUP_HOME",
  "MISE_CACHE_DIR", "MISE_CONFIG_DIR", "MISE_DATA_DIR", "MISE_STATE_DIR", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "CARGO_BUILD_JOBS", "RUST_TEST_THREADS"];
/** No step of a check ends with this. */
const CHANGED = 78, MOVED = 79;
/** What breaks a step without a word about the commit. Some tests play a full disk and say the same, so there has to be no room now either. */
const NO_ROOM = /No space left on device|\bENOSPC\b|database or disk is full/, NO_NETWORK = /Could not resolve host|failed to download|Timeout was reached|error sending request|\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ERR_PNPM_\w*FETCH\w*)\b/;
/** Cargo and pnpm warn of each try that fails, and go on. */
const withoutWarnings = said => said.replaceAll(/^ *(warning: |\[?WARN\b).*$/gm, "");
const hasRoom = folder => (disk => disk.bavail * disk.bsize)(statfsSync(folder)) >= 2 ** 30;
/**
 * What failed by the time that this was written, or why nothing did and the run only broke. `why` says what cut the run, if anything did.
 * A test that failed by its name counts whatever cut the run later, also if its step never ended. Of a step without one nobody knows then.
 */
function whatFailed(log, folder, why) {
  const { steps, first } = failedSoFar(log), isFull = !hasRoom(folder), isNamed = one => one.name === first?.step || failedByThemselves(one.said).length > 0;
  const broke = one => isFull && NO_ROOM.test(ofFailed(one.said)) ? "the disk was full" : isNamed(one) ? undefined : why ?? (NO_NETWORK.test(withoutWarnings(one.said)) ? "something did not arrive over the network" : undefined);
  const bad = steps.filter(one => !broke(one));
  if (first && !steps.some(one => one.name === first.step)) bad.unshift({ name: first.test, said: "" });
  return { bad, why: steps.map(broke).find(Boolean) ?? why };
}
/** The names of the tests that failed, or of a step that names none, as many as a status has room for. Everybody can read it, so no path of a computer stands there. */
function sayFailed(steps) {
  const isOfAComputer = name => name.includes(homedir()) || /(^|[\s"'(])(~|file:)?\/\w/.test(name);
  const names = [...new Set(steps.flatMap(({ name, said }) => failedTests(said).length > 0 ? failedTests(said).map(test => isOfAComputer(test) ? name : test) : [name]))];
  const some = (count) => `Failed: ${names.slice(0, count).join(", ")}${count < names.length ? ` and ${names.length - count} more` : ""}`;
  const fits = names.map((_, at) => some(names.length - at)).find(text => text.length < 140);
  return fits ?? `Failed: ${names[0].slice(0, 100)}…${names.length > 1 ? ` and ${names.length - 1} more` : ""}`;
}
/**
 * A commit that `main` itself once was at. One that only came in with a branch is none: nobody checked it as `main`, and nobody has to have
 * read it, because a review reads the end of a branch. Whatever GitHub never had there is not even fetched.
 */
function commitOfTrunk(commit) {
  fetch();
  if (!git("rev-list", "--first-parent", ORIGINS).split("\n").includes(commit)) refuse(`${TRUNK} was never at ${short(commit)}, so a Mac does not run it. Only a pull request, by its number, or a state of ${TRUNK} itself runs here.`);
  return commit;
}
/** The Mac's part of a commit, in a copy of its own that stays, so that Cargo need not build everything each time. */
async function mac(given) {
  if (process.platform !== "darwin") refuse("Only a Mac can run the Mac's part.");
  const isCommit = /^[0-9a-f]{40}$/.test(given ?? "");
  if (given !== TRUNK && !isCommit && !/^\d+$/.test(given ?? "")) refuse(`Name the number of a pull request, ${TRUNK}, or the whole ID of a commit of ${TRUNK}.`);
  const commit = given === TRUNK ? headOf(TRUNK) : isCommit ? commitOfTrunk(given) : commitFromHere(given), before = macOf(statusesOf(commit));
  if (before?.state === "failure") refuse(`The Mac's part of ${short(commit)} is red. ${before.description}\n${HELPS}`);
  fetch(commit);
  const folder = join(cache, "mac"), log = join(cache, `mac-${short(commit)}-${process.pid}.log`);
  mkdirSync(cache, { recursive: true });
  if (!existsSync(folder)) git("worktree", "add", "--quiet", "--detach", folder, commit);
  const say = (state, description) => again(() => gh("api", `repos/{owner}/{repo}/statuses/${commit}`, "--silent", "-f", "context=Mac", "-f", `state=${state}`, "-f", `description=${description.slice(0, 139)}`));
  console.log(`${isCommit ? `${TRUNK} was` : `${given === TRUNK ? TRUNK : `#${given}`} is`} at ${short(commit)}. This waits for the lock for heavy jobs, then takes minutes. The log: ${log}`);
  say("pending", "The Mac's part runs, or waits for its turn");
  writeFileSync(log, "");
  const child = spawn("lockf", ["-k", join(cache, "heavy.lock"), "sh", "-c", `{ [ -z "$(git status --porcelain)" ] || exit ${CHANGED}; git checkout --quiet --detach ${commit} && mise exec -- pnpm --dir web install --frozen-lockfile && mise exec -- node scripts/check.mjs --mac --verbose; } >> "$ORCHARD_MAC_LOG" 2>&1; code=$?
    [ "$(git rev-parse HEAD)" = ${commit} ] || exit ${MOVED}; [ -z "$(git status --porcelain)" ] || exit ${CHANGED}; exit $code`], {
    cwd: folder, detached: true, stdio: ["ignore", "inherit", "inherit"],
    env: { ...Object.fromEntries(HANDED_ON.filter(name => name in process.env).map(name => [name, process.env[name]])), CARGO_TARGET_DIR: join(folder, "target"), ORCHARD_MAC_LOG: log, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), "Library/Caches/ms-playwright") },
  });
  // The lock, the shell and the check are one group.
  let stopped;
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => {
    // What the signal itself breaks is no failure.
    stopped ??= readFileSync(log, "utf8");
    process.kill(-child.pid, name);
  });
  const code = await new Promise((done, failed) => child.on("error", failed).on("close", done));
  const none = (why, more = "") => {
    say("error", `No result: ${why}`);
    refuse(`No result: ${why}. It may run again at the same commit.${more && `\n${more}`}`);
  };
  // What ran there can be of another commit.
  if (code === MOVED) none(`somebody took ${folder.replace(homedir(), "~")} to another commit`);
  const said = stopped ?? readFileSync(log, "utf8"), { steps, ran, passed, failed, skipped, minutes } = read(said);
  const cut = stopped !== undefined ? "somebody stopped it" : code === CHANGED ? `somebody changed files in ${folder.replace(homedir(), "~")}` : code > 128 ? `a signal ended it with ${code}` : undefined;
  if (!cut && code === 0 && ran === MACS && passed > 0 && failed === 0 && steps.every(one => one.is === "pass")) {
    const says = `Passed ${MACS}: ${passed} tests, ${skipped} skipped, in ${minutes} min`;
    say("success", says);
    return console.log(says);
  }
  const { bad, why } = whatFailed(said, folder, cut);
  if (bad.length === 0 && (failed === 0 || why)) none(why ?? `it ended with ${code}, and no step says why`, last(said));
  for (const one of bad) console.log(`== ${one.name}\n${whyFailed(one.said).text}\n`);
  const says = bad.length > 0 ? sayFailed(bad) : `Failed: ${failed} of its tests, and no step says which`;
  say("failure", says);
  refuse(`${says}\n${HELPS}`);
}

/** What failed by chance on a commit, as GitHub's check of `main` left it there. */
function chance(given) {
  const commit = given === TRUNK ? headOf(TRUNK) : given;
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) refuse(`Name the whole ID of a commit, or ${TRUNK}.`);
  // Both that run the whole of `main` leave one with this name at the same commit, and of those GitHub may name only the newest unless asked for all.
  const { check_runs } = JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/check-runs?check_name=${encodeURIComponent(CHANCE)}&filter=all&per_page=100`)));
  const failures = check_runs.flatMap(({ output }) => JSON.parse(HIDDEN("again").exec(output?.text ?? "")?.[1] ?? "[]")), issues = readIssues(gh);
  for (const { key, url } of putDown(gh, issues, failures)) console.log(`${key}: ${url}`);
  if (failures.length === 0) console.log(`No test failed by chance at ${short(commit)}.`);
  const late = overdue(issues);
  if (late.length > 0) console.log(`Nobody repaired in time:\n${late.map(one => `  ${one}`).join("\n")}`);
}

const [what, ...given] = process.argv.slice(2), command = new Map(Object.entries({ status, merge, mac, chance })).get(what);
try {
  if (!command) refuse(`Usage: node scripts/merge.mjs status [<number>] | merge <number> [--repairs "<how>"] | mac <number, ${TRUNK} or commit of ${TRUNK}> | chance <commit or ${TRUNK}>`);
  await command(...given);
} catch (error) {
  console.error([error.message, error.code === "ETIMEDOUT" && "It took longer than a minute."].filter(Boolean).join("\n"));
  process.exitCode = 1;
}
