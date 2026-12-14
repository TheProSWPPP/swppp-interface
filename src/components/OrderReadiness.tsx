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
          <strong>{retry ? "Last attempt" : "Before delivery"}</strong>
          {manual && <p>Confirm the document list with the staff handling this order.</p>}
          {delivery && (
            <>
              {folder==="ready" && delivery.total>0 && <div className="package-meter" aria-hidden="true">
                {Array.from({length:delivery.total},(_,i)=><i key={i} data-filled={i<delivery.matches} />)}
              </div>}
              <p>
                {folder === "ready"
                  ? delivery.matches + " of " + delivery.total + " document types matched by PDF name."
                  : folder === "none"
                    ? "No project folder linked."
                    : "Folder contents unverified."}
              </p>
              {delivery.issues.length > 0 && (
                <ul>
                  {delivery.issues.map(({ name, reason }) => (
                    <li key={name}>
                      <b>{name}</b>
                      <span>{reason}</span>
                    </li>
                  ))}
                </ul>
              )}
              {isOrderOptionSelected(project.needHardCopy) && (
                <p>Hard copy requested. Confirm printing and delivery.</p>
              )}
              {folder === "ready" && <p>Check file contents and versions before sending.</p>}
            </>
          )}
        </>
      )}
      {!knownTemplate(project) && <p>Template unknown. Confirm the default document list.</p>}
    </div>
  );
}
