import { useState } from "react";
import { createRootRoute, createRoute, createRouter, RouterProvider, type RouterHistory } from "@tanstack/react-router";
import { Shell } from "./app.tsx";
import { AccountsPage } from "./screens/Accounts.tsx";
import { NeedsPage } from "./screens/Needs.tsx";
import { NewTaskPage } from "./screens/NewTask.tsx";
import { PacksPage } from "./screens/Packs.tsx";
import { NewProjectPage, ProjectPage, ProjectsPage } from "./screens/Projects.tsx";
import { SettingsPage } from "./screens/Settings.tsx";
import { TaskPage } from "./screens/Task.tsx";
import { WorkPage } from "./screens/Work.tsx";
import { Title } from "./ui/parts.tsx";
import { follow, NEEDS_YOU, readQuery, writeQuery } from "./ui/route.ts";

// Every address of the page. An address is a promise: people keep it in notes and in bookmarks. Do not
// take one away.

const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });
const getParentRoute = () => root;

const project = createRoute({
  getParentRoute, path: "/projects/$projectId", component: () => {
    const { projectId } = project.useParams();
    return <ProjectPage key={projectId} id={projectId} />;
  },
});

const newTask = createRoute({
  getParentRoute, path: "/projects/$projectId/new", component: () => {
    const { projectId } = newTask.useParams();
    return <NewTaskPage key={projectId} projectId={projectId} />;
  },
});

const task = createRoute({
  getParentRoute, path: "/tasks/$taskId", component: () => {
    const { taskId } = task.useParams();
    return <TaskPage key={taskId} id={taskId} params={new URLSearchParams(task.useSearch())} />;
  },
});

const work = createRoute({
  getParentRoute, path: "/work", component: () => <WorkPage params={new URLSearchParams(work.useSearch())} />,
});

const routes = root.addChildren([
  createRoute({ getParentRoute, path: "/needs-you", component: NeedsPage }),
  // Where it was before it had a name of its own.
  createRoute({ getParentRoute, path: "/", component: NeedsPage }),
  createRoute({ getParentRoute, path: "/inbox", component: NeedsPage }),
  work,
  createRoute({ getParentRoute, path: "/projects", component: ProjectsPage }),
  createRoute({ getParentRoute, path: "/projects/new", component: NewProjectPage }),
  project,
  newTask,
  task,
  createRoute({ getParentRoute, path: "/accounts", component: AccountsPage }),
  createRoute({ getParentRoute, path: "/packs", component: PacksPage }),
  createRoute({ getParentRoute, path: "/settings", component: SettingsPage }),
]);

const openRouter = (history: RouterHistory) => createRouter({
  routeTree: routes, history,
  // Every value in an address is text. The router would otherwise read `rev=3` as a number and write quotes.
  parseSearch: readQuery, stringifySearch: writeQuery,
  // An error while drawing goes to the browser's console, not into the page in the router's words.
  disableGlobalCatchBoundary: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof openRouter>;
  }
}

/** The pages of one session. A router keeps what it drew last, and none of that may show in the next session. */
export function Pages({ history }: { history: RouterHistory }) {
  const [router] = useState(() => {
    const own = openRouter(history);
    follow(own);
    return own;
  });
  return <RouterProvider router={router} />;
}

function NotFound() {
  return (
    <div className="page">
      <Title name="Not found">There is nothing at this address</Title>
      <p><a href={NEEDS_YOU}>Go to what needs you</a></p>
    </div>
  );
}
