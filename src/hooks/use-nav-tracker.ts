"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useNavHistory } from "@/lib/nav-history";

/** 监听路由变化，自动记录到导航历史栈 */
export function useNavTracker() {
  const pathname = usePathname();
  const params = useSearchParams();
  const query = params.toString();

  useEffect(() => {
    useNavHistory.getState().push(query ? `${pathname}?${query}` : pathname);
  }, [pathname, query]);
}
