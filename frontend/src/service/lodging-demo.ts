export const lodgingDemoId = "900000001";
export const lodgingDemoPath = "/?view=stay-dates&lodgingId=" + lodgingDemoId;

export function isLodgingDemoDetail(params: URLSearchParams) {
  const view = params.get("view");
  return params.get("lodgingId") === lodgingDemoId && (view === null || view === "stay-dates");
}
