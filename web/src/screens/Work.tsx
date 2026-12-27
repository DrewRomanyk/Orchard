import { useEffect } from "react";
import { useWork } from "../frame/Sidebar.tsx";
import { Title } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { Page, WorkView } from "./WorkView.tsx";

/** The work of every project. */
export function WorkPage({ params }: { params: URLSearchParams }) {
  const work = useWork();
  // The page could once be narrowed to a project, which is a page of its own now.
  const only = work.projects?.find(({ id }) => id === params.get("project"))?.id;
  useEffect(() => {
    if (only !== undefined) go(href(["projects", only], { initiative: params.get("initiative") ?? undefined }), { replace: true });
  }, [only, params]);
  return (
    <Page>
      <Title name="All work" className="sr-only">All work</Title>
      <WorkView work={work} of={{}} />
    </Page>
  );
}
