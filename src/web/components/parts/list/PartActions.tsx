import { Link } from "react-router-dom";
import type { PartSummary } from "@shared/types";
import { useAccess } from "../../../lib/access";

export type PartActionsProps = {
  detailState?: { partsSearch: string };
  archivePart: (part: PartSummary) => void;
  restorePart: (part: PartSummary) => void;
  permanentlyDeletePart: (part: PartSummary) => void;
  duplicatePart: (part: PartSummary) => void;
};

export function PartActions({ part, actions, mobile = false }: {
  part: PartSummary;
  actions: PartActionsProps;
  mobile?: boolean;
}) {
  const { isAdmin, canEdit } = useAccess();
  const { archivePart, restorePart, permanentlyDeletePart, duplicatePart } = actions;
  const link = mobile ? "btn" : "text-app-link hover:underline";
  const danger = mobile ? "btn text-app-danger" : "text-app-danger hover:underline";
  return (
    <>
      <Link className={link} state={actions.detailState} to={`/parts/${part.id}`}>詳細</Link>
      {canEdit && <Link className={link} to={`/parts/${part.id}/edit`}>編集</Link>}
      {canEdit && <button className={link} onClick={() => duplicatePart(part)}>複製</button>}
      {isAdmin && (part.archivedAt ? (
        <>
          <button className={mobile ? "btn text-app-link" : link} onClick={() => restorePart(part)}>復元</button>
          <button className={danger} onClick={() => permanentlyDeletePart(part)}>完全削除</button>
        </>
      ) : (
        <button className={danger} onClick={() => archivePart(part)}>削除</button>
      ))}
    </>
  );
}
