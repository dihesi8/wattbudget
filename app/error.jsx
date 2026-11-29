'use client';
// Shown instead of a blank screen if anything unexpected breaks in the browser.
export default function Error({reset}){
  return <div className="w" style={{padding:'120px 18px',textAlign:'center'}}>
    <h2>Something went wrong</h2>
    <p style={{color:'var(--mu)',margin:'12px 0 20px'}}>The page hit an unexpected problem. Your appliance list is not saved, so you may need to add them again.</p>
    <button className="btn2 btn-cut" onClick={()=>reset()}>Try again</button>
  </div>;
}
