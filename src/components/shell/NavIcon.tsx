import { IconBed, IconChart, IconCopy, IconFlag, IconHistory, IconLink, IconQueue, IconScan, IconSearch, IconShield, IconUpload, IconUser, IconUsers } from "@/components/icons";
import type { NavIcon as NavIconName } from "./nav";

const MAP = {
  user: IconUser,
  bed: IconBed,
  scan: IconScan,
  search: IconSearch,
  link: IconLink,
  shield: IconShield,
  history: IconHistory,
  users: IconUsers,
  upload: IconUpload,
  queue: IconQueue,
  flag: IconFlag,
  copy: IconCopy,
  chart: IconChart,
} as const;

export function NavIcon({ name, size = 20 }: { name: NavIconName; size?: number }) {
  const C = MAP[name];
  return <C size={size} />;
}
