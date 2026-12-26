import { useState, type FormEvent } from "react";
import FoodArt from "./FoodArt";

type Profile = { name: string; city: string; address?: string; diet: string; allergens: string[]; default_budget: number };
type Props = {
  mode: "login" | "signup" | "profile"; profile: Profile | null; city: string;
  cities: string[]; busy: boolean; error: string;
  onClose: () => void; onMode: (mode: "login" | "signup") => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void; onSignOut: () => void;
};
const allergens = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];
const label = (v: string) => v === "peanut" ? "Peanuts" : v === "tree_nut" ? "Tree nuts" : v[0].toUpperCase() + v.slice(1);

export default function AccountDrawer({ mode, profile, city, cities, busy, error, onClose, onMode, onSubmit, onSignOut }: Props) {
  const [diet, setDiet] = useState(profile?.diet || "veg");
  const [selected, setSelected] = useState<string[]>(profile?.allergens || []);
  const isProfile = mode === "profile";
  return <aside className="account-drawer" role="dialog" aria-modal="true" aria-label={isProfile ? "Profile and preferences" : mode === "login" ? "Login" : "Sign up"} onClick={e => e.stopPropagation()}>
    <button className="drawer-close" onClick={onClose} aria-label="Close drawer">×</button>
    <div className="account-heading"><div>
      <h2>{isProfile ? "Profile & preferences" : mode === "login" ? "Login" : "Sign up"}</h2>
      {!isProfile && <button className="text-link" onClick={() => onMode(mode === "login" ? "signup" : "login")}>
        {mode === "login" ? "or create an account" : "or login to your account"}</button>}
      <div className="short-rule"/>
    </div><div className="account-art"><FoodArt variant={0}/></div></div>
    <form className="account-form" onSubmit={onSubmit}>
      {mode !== "login" && <label>Name<input name="name" defaultValue={profile?.name} required /></label>}
      {mode !== "login" && <><label>Delivery address<input name="address" defaultValue={profile?.address} required /></label>
        <label>City<select name="city" defaultValue={profile?.city || city}>{cities.map(c => <option key={c}>{c}</option>)}</select></label></>}
      {!isProfile && <><label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required /></label></>}
      {isProfile && <>
        <fieldset><legend>Diet</legend><div className="choice-list">{["veg", "nonveg", "jain", ...(diet === "eggetarian" ? ["eggetarian"] : [])].map(d =>
          <button key={d} type="button" className={diet === d ? "chosen" : ""} aria-pressed={diet === d} onClick={() => setDiet(d)}>
            {({ veg: "Veg", nonveg: "Non-Veg", jain: "Jain", eggetarian: "Eggetarian" } as Record<string,string>)[d]}</button>)}</div>
          <input type="hidden" name="diet" value={diet}/></fieldset>
        <fieldset><legend>Allergens</legend><p className="field-help">Select everything you need to avoid.</p>
          <div className="choice-list">{Array.from(new Set([...allergens, ...selected])).map(a =>
            <button key={a} type="button" className={selected.includes(a) ? "chosen" : ""} aria-pressed={selected.includes(a)}
              onClick={() => setSelected(old => old.includes(a) ? old.filter(x => x !== a) : [...old, a])}>{label(a)}</button>)}</div>
          <input type="hidden" name="allergens" value={selected.join(",")}/></fieldset>
        <label>Default budget (₹)<input name="default_budget" type="number" min="0" defaultValue={profile?.default_budget ?? 500} required /></label>
      </>}
      {error && <p className="account-error" role="alert">{error}</p>}
      <button className="account-submit" disabled={busy}>{busy ? "PLEASE WAIT…" : isProfile ? "SAVE PREFERENCES" : mode === "login" ? "LOGIN" : "CONTINUE"}</button>
      {!isProfile && <p className="field-help">By continuing, you agree to use Twiggy Genie responsibly.</p>}
    </form>
    {isProfile && <button className="signout" onClick={onSignOut}>Sign out</button>}
  </aside>;
}
