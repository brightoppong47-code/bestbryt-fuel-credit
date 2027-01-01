export const BUSINESS_LOGO_URL = import.meta.env.BASE_URL + "brand/bbv-logo-2027.png";
export function BusinessLogo({src,className=""}:{src?:string|null;className?:string}){
  return <img src={src || BUSINESS_LOGO_URL} alt="BESTBRYT VENTURES logo"
    className={"h-full w-full object-contain "+className}
    onError={event=>{const fallback=new URL(BUSINESS_LOGO_URL,document.baseURI).href;if(event.currentTarget.src!==fallback)event.currentTarget.src=fallback;}}/>;
}
