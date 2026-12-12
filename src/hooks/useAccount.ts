import { useEffect, useState } from "react"
import { getCurrentAccount, listAccounts, subscribeAccount, type Account } from "@/lib/account"

/** 当前登录账号 + 成员列表，账号变动（登录/登出/改名/加成员）自动刷新 */
export function useAccount() {
  const [account, setAccount] = useState<Account | null>(() => getCurrentAccount())
  const [accounts, setAccounts] = useState<Account[]>(() => listAccounts())

  useEffect(() => {
    const sync = () => {
      setAccount(getCurrentAccount())
      setAccounts(listAccounts())
    }
    sync()
    return subscribeAccount(sync)
  }, [])

  return { account, accounts, loggedIn: Boolean(account) }
}
