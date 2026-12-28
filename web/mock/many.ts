import type { Mock } from "./server.ts";
import type { Task } from "../src/api/types.ts";

const NAMES = [
  "Orchard", "A project with a name that is much longer than any sidebar could ever be, and then some more", "東京の天気予報アプリ", "تطبيق المواعيد والتذكيرات اليومية للفرق الصغيرة",
  "Donaudampfschifffahrtsgesellschaftskapitänskajüte", "Ελληνικά", "🌳", "a", "Проект с длинным названием, которое не помещается",
];
const TITLES = [
  "Keep long logs readable", "予定の変更をチーム全員に知らせ、過去の記録も残しておく仕組みを作る", "إظهار الفرق بين نسختين من التصميم قبل الموافقة عليه من صاحب المشروع",
  "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz", "Say when a check was skipped, why it was skipped, and what the owner can do about it the next time it happens",
];

/**
 * Fills a mock with far more than anybody has: 1200 tasks, with long names and in several scripts. Most are done, as in life.
 * With `goals`, each project has as many initiatives, and one part of its tasks belongs to none.
 */
export function many(mock: Mock, projects = 30, each = 40, goals = 0): void {
  const { world } = mock;
  const like = (id: string) => JSON.stringify(mock.task(id));
  const kinds = { "t-late": 1, "t-aside": 1, "t-pays": 3, "t-names": 2, "t-index": each - 7 };
  const samples = Object.entries(kinds).flatMap(([id, n]) => Array<[string, string]>(n).fill([id, like(id)]));
  const [first] = world.projects;
  world.projects = Array.from({ length: projects }, (_, p) => ({ ...structuredClone(first!), id: `p${p}`, name: NAMES[p] ?? `Project ${p + 1}` }));
  for (const [p, project] of world.projects.entries()) Object.assign(project, mock.names.suggest(project.name, world.projects.slice(0, p)));
  world.tasks = world.projects.flatMap((project, p) => samples.map(([id, text], n): Task => ({
    ...JSON.parse(text.replaceAll(`"${id}`, `"p${p}-n${n}`).replaceAll('"req-', `"p${p}-n${n}-req-`)) as Task,
    projectId: project.id, title: `${TITLES[(p + n) % TITLES.length]} ${p + 1}.${n + 1}`,
  })));
  world.tasks.forEach((task, n) => {
    const goal = n % each % (goals + 1);
    if (goal) task.initiativeId = `${task.projectId}-i${goal}`;
    else delete task.initiativeId;
  });
  world.initiatives = world.projects.flatMap((project, p) => Array.from({ length: goals }, (_, i) => {
    const id = `p${p}-i${i + 1}`;
    return { ...world.initiatives[0]!, id, projectId: project.id, name: `${TITLES[(p + i) % TITLES.length]} ${p + 1}, goal ${i + 1}`, tasks: world.tasks.filter((task) => task.initiativeId === id).map((task) => task.id) };
  }));
}
