// The intake lookup writes "State check: order says XX, address ... geocodes to YY" when the typed
// state and the geocoded site disagree. Generation picks the template from the order, so approval
// waits until a person makes the State field and the address state match the geocoded state.
const CODES={ALABAMA:'AL',ALASKA:'AK',ARIZONA:'AZ',ARKANSAS:'AR',CALIFORNIA:'CA',COLORADO:'CO',CONNECTICUT:'CT',DELAWARE:'DE','DISTRICT OF COLUMBIA':'DC',FLORIDA:'FL',GEORGIA:'GA',HAWAII:'HI',IDAHO:'ID',ILLINOIS:'IL',INDIANA:'IN',IOWA:'IA',KANSAS:'KS',KENTUCKY:'KY',LOUISIANA:'LA',MAINE:'ME',MARYLAND:'MD',MASSACHUSETTS:'MA',MICHIGAN:'MI',MINNESOTA:'MN',MISSISSIPPI:'MS',MISSOURI:'MO',MONTANA:'MT',NEBRASKA:'NE',NEVADA:'NV','NEW HAMPSHIRE':'NH','NEW JERSEY':'NJ','NEW MEXICO':'NM','NEW YORK':'NY','NORTH CAROLINA':'NC','NORTH DAKOTA':'ND',OHIO:'OH',OKLAHOMA:'OK',OREGON:'OR',PENNSYLVANIA:'PA','RHODE ISLAND':'RI','SOUTH CAROLINA':'SC','SOUTH DAKOTA':'SD',TENNESSEE:'TN',TEXAS:'TX',UTAH:'UT',VERMONT:'VT',VIRGINIA:'VA',WASHINGTON:'WA','WEST VIRGINIA':'WV',WISCONSIN:'WI',WYOMING:'WY'};
const KNOWN=new Set(Object.values(CODES));
const code=value=>{const text=String(value??'').trim().toUpperCase();return KNOWN.has(text)?text:CODES[text]||'';};
export function stateCheckHold(project){
 const match=/State check: order says ([A-Z]{2}), address(?: \(ZIP \d{5}\))? geocodes to ([A-Z]{2})/.exec(String(project?.environmentLookupNotes?.overall??''));
 if(!match)return '';
 const site=match[2];
 const address=[...String(project.projectAddress??'').matchAll(/,\s*([A-Za-z][A-Za-z ]*?)(?=\s*(?:,|-|\d|$))/g)].map(m=>code(m[1])).filter(Boolean).pop()||'';
 if(code(project.state)===site&&address===site)return '';
 return `State check failed: the order says ${match[1]} but the project address geocodes to ${site}. Correct the State field and the state in the project address before approving.`;
}
