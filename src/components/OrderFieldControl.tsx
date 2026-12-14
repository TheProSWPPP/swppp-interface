import { useState, type ChangeEventHandler, type HTMLInputTypeAttribute } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { sitePoint } from "../siteMap";
import { formatDay } from "../documentQueue";

type Props = {
  id: string;
  value: string | number;
  multiline?: boolean;
  type?: HTMLInputTypeAttribute;
  rawDate?: string;
  rows?: number;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  className: string;
  onChange?: ChangeEventHandler<HTMLInputElement | HTMLTextAreaElement>;
  onBlur?: () => void;
  "aria-describedby"?: string;
  "aria-label"?: string;
};

export default function OrderFieldControl({ multiline, rawDate, type, rows, ...control }: Props) {
  const [expanded, setExpanded] = useState(false);
  if (control.disabled || control.readOnly) {
    const value = type === "date" && control.value
      ? formatDay(String(control.value))
      : String(control.value ?? "").trim() || rawDate || "";
    const long = value.length > 320;
    const steps = control.id === "order-input-sequenceActivities" ? value.split(/\r?\n\s*\r?\n/) : [];
    const outlined = steps.length > 1 && steps.every(step => /^.{1,90}\r?\n\S/.test(step));
    return (
      <div className="order-read-field">
        <output id={control.id} aria-live="off" aria-describedby={control["aria-describedby"]}
          aria-label={control["aria-label"]} className={value ? "order-value" : "order-value order-empty"}
          data-clamped={long && !expanded}>
          {outlined ? steps.map((step,index)=>{
            const headingEnd=step.indexOf("\n");
            return <span key={index} className="activity-step"><b>{step.slice(0,headingEnd)}</b>{step.slice(headingEnd)}</span>;
          }) : value || "Not recorded"}
        </output>
        {long && <button type="button" className="order-value-toggle" aria-expanded={expanded}
          aria-controls={control.id} onClick={() => setExpanded(current => !current)}>
          {expanded ? "Show less" : "Show all"}<ChevronDown size={15} aria-hidden="true"/>
        </button>}
      </div>
    );
  }
  return multiline ? <textarea rows={rows} {...control} /> : <input type={type} {...control} />;
}

export function OrderMapLink({ latitude, longitude }: { latitude: string; longitude: string }) {
  const point = sitePoint(latitude, longitude);
  if (!point) return <span className="text-xs text-slate-600">Check both coordinates to view the U.S. map.</span>;
  const [lat, lon] = point;
  return <a href={`https://www.google.com/maps?q=${lat},${lon}`} target="_blank" rel="noopener noreferrer"
    className="text-xs text-brand-600 hover:text-brand-800 flex items-center hover:underline">
    Google Maps <ExternalLink className="h-3 w-3 ml-1" />
  </a>;
}
