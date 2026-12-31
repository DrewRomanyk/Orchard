import { choose, useSettings } from "../ui/settings.ts";

/** Two arrangements of the same findings. */
export type ReviewView = "beside" | "inside";

export const REVIEW_VIEWS: Record<ReviewView, string> = { beside: "Beside the code", inside: "In the code" };

export const showReviews = (view: ReviewView) => choose({ review: view === "beside" ? undefined : view });

export const useReviewView = (): ReviewView => useSettings().review ?? "beside";
