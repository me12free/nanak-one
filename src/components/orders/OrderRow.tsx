import Link from "next/link";
import type { OrderListItem } from "@/lib/contracts";
import { fmtDateTime, fmtRelative } from "@/components/format";
import { IconFlask, IconImage, IconPill, IconStop } from "@/components/icons";
import { KIND_LABEL, KIND_VERB, orderLine } from "./orderText";

export function OrderRow({ order, canAct, now }: { order: OrderListItem; canAct: boolean; now: Date }) {
  const Icon = order.kind === "medication" ? IconPill : order.kind === "lab" ? IconFlask : IconImage;
  const overdue = order.dueAt ? new Date(order.dueAt).getTime() < now.getTime() : false;
  return (
    <li className="flex flex-col gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-2/50 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 gap-3">
        <span className="grid size-9 flex-none place-items-center rounded-md bg-primary-tint text-primary" aria-hidden="true">
          <Icon size={17} />
        </span>
        <div className="min-w-0">
          <p className="eyebrow">{KIND_LABEL[order.kind]}</p>
          <p className="font-medium leading-snug">{orderLine(order)}</p>
          <p className="tabular mt-0.5 text-[0.75rem] text-muted">
            {order.dueAt ? (
              <>
                Due {fmtDateTime(order.dueAt)}{" "}
                <span className={overdue ? "font-semibold text-danger" : ""}>({overdue ? `overdue, ${fmtRelative(order.dueAt, now)}` : fmtRelative(order.dueAt, now)})</span>
              </>
            ) : (
              "No due time"
            )}
          </p>
          {order.identityUnresolved && (
            <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-danger">
              <IconStop size={16} />
              No confirmed patient for this order. It cannot be acted on.
            </p>
          )}
        </div>
      </div>
      {canAct && !order.identityUnresolved && order.status === "active" && (
        <Link href={`/orders/${order.id}/act`} className="btn btn-primary sm:min-w-[7rem]">
          {KIND_VERB[order.kind]}
        </Link>
      )}
    </li>
  );
}
