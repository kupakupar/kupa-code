import appIconUrl from "../../../../assets/kupa/kupa-180.png";

export function KupaAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
