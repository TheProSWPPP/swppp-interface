import type { ReactNode } from "react";
import { SurveyPrint } from "./SurveyHeader";

type Props = {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

export function SuiteBanner({ title, children, actions, className = "" }: Props) {
  return (
    <header className={`survey-header suite-banner ${className}`}>
      <SurveyPrint />
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions}
    </header>
  );
}
