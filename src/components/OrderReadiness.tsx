import MissingInfoDraft from "./MissingInfoDraft";
import { isIntakeOrder } from "../../lib/orderIntake.js";
import { ChevronRight } from "lucide-react";
import type { Project } from "../data";
import type { ProjectDropboxFile } from "../lib/projectDocumentsApi";
import { isOrderOptionSelected } from "../orderOptions";
import { deliveryChecks, inputChecks, knownTemplate } from "../orderReadiness";
import type { OrderEnvironmentReview } from "../orderReview";
import { focusOrderSection } from "../orderSectionFocus";
import type { FolderState } from "./OrderDropboxFiles";

interface Props {
  project: Project;
  review: OrderEnvironmentReview;
  files: ProjectDropboxFile[];
  folder: FolderState;
  pending?: string | null;
}

export default function OrderReadiness({ project, review, files, folder, pending }: Props) {
  const retry = project.status === "Generation Incomplete" || project.status === "Generation Failed";
  const preparing = isIntakeOrder(project);
  const manual = project.isIndustrial || project.status === "Manual Processing";
  const inputs = preparing ? inputChecks(project, review) : [];
  const delivery =
    (!preparing || retry) && folder !== "loading"
      ? deliveryChecks(project, folder === "ready" ? files : null)
      : null;
  const hardCopy = isOrderOptionSelected(project.needHardCopy);
  const readyForReview = project.status === "Generated" && !manual && knownTemplate(project) &&
    project.generationState !== "stale" && delivery && delivery.matches === delivery.total;
  const sections = [
    { label: "Required for approval", items: inputs.filter((i) => i.required) },
    { label: "Review", items: inputs.filter((i) => !i.required) },
  ];

  return (
    <div className="order-readiness" aria-label="Document readiness" role="group">
      {preparing && (
        <>
          <strong>
            {manual ? "Before manual processing" : retry ? "Before retrying" : "Before generation"}
          </strong>
          {pending && <p role="status">{pending}</p>}
          {sections.map(
            ({ label, items }) =>
              items.length > 0 && (
                <div key={label}>
                  <span>{label}</span>
                  {items.map((item) => (
                    <button type="button" key={item.target} onClick={() => focusOrderSection(item.target)}>
                      {item.label}
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              ),
          )}
          <MissingInfoDraft project={project} pending={!!pending} />
          {!pending && !inputs.length && (
            <p>No gaps detected in the checked fields. Review the order before approval.</p>
          )}
        </>
      )}
      {(!preparing || retry) && (
        <>
          <strong>{retry ? "Last attempt" : "Document preparation"}</strong>
          {manual && <p>Confirm the document list with the staff handling this order.</p>}
          {delivery && (
            <>
              {folder === "ready" ? (
                <>
                  <div className="prep-count">
                    <b>Automated documents</b>
                    <span data-ready={!!readyForReview}>
                      {delivery.matches} of {delivery.total} {readyForReview ? "ready for review" : "matched"}
                    </span>
                  </div>
                  <div className="package-meter" aria-hidden="true">
                    {Array.from({ length: delivery.total }, (_, i) => (
                      <i key={i} data-filled={i < delivery.matches} />
                    ))}
                  </div>
                </>
              ) : (
                <p>{folder === "none" ? "No project folder linked." :
                  folder === "missing" ? "Couldn’t confirm the Dropbox folder for this order." :
                  folder === "restricted" ? "Job Order matched in a shared folder." :
                  folder === "error" ? "Couldn’t load the Dropbox file list." :
                  "Open Dropbox to check the files."}</p>
              )}
              {(delivery.issues.length > 0 || hardCopy) && (
                <ul>
                  {delivery.issues.map(({ name, reason }) => (
                    <li key={name}>
                      <b>{name === "SWPPP" ? "SWPPP plan" : name}</b>
                      <span>{reason}</span>
                    </li>
                  ))}
                  {hardCopy && <li className="prep-print"><b>Hard copy</b><span>Requested</span></li>}
                </ul>
              )}
              {folder === "ready" && <p className="prep-hint">Based on Dropbox filenames. Check contents and versions before sending.</p>}
            </>
          )}
        </>
      )}
      {!knownTemplate(project) && <p>Template unknown. Confirm the default document list.</p>}
    </div>
  );
}
