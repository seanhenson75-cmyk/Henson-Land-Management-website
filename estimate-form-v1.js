(() => {
  const form = document.querySelector("#estimateForm");
  const web = document.querySelector("#estimateWeb");
  const text = document.querySelector("#estimateText");
  const status = document.querySelector("#estimateStatus");
  const challenge = document.querySelector("#estimateChallenge");
  if (!form || !web || !text || !status || !challenge) return;
  let config, widget, token = "", busy = false, delivered = false;
  const say = (s) => { status.textContent = s; };
  const fields = () => Object.fromEntries(new FormData(form));
  function prepareText() {
    const f = fields();
    const msg = ["Estimate Request - Henson Land Management","", "Name: "+f.name, "Phone: "+f.phone, "Email: "+(f.email || "Not provided"), "Job location: "+f.location, "Service: "+f.service, "", "Project: "+f.description].join("\n");
    const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    window.dispatchEvent(new CustomEvent("henson:text-intent"));
    window.location.href = "sms:+18643679102" + (appleMobile ? "&" : "?") + "body=" + encodeURIComponent(msg);
    say("Review and send the text in your messaging app. If it didn’t open, call 864-367-9102.");
  }
  text.disabled = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || delivered || !form.reportValidity()) return;
    if (event.submitter === text) { prepareText(); return; }
    if (!config?.enabled) { say("Online requests are unavailable. Please call or text 864-367-9102."); return; }
    if (!token) { say("Complete the security check, then try again."); return; }
    busy = true; web.disabled = true; say("Sending your request…");
    try {
      const reply = await fetch("/api/estimate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...fields(), token}),signal:AbortSignal.timeout(20000)});
      const result = await reply.json();
      if (!reply.ok || result.received !== true) {
        say(reply.status === 422 ? "The security check expired. Complete it and try again." : reply.status === 400 ? "Please check your contact and project details, then try again." : "We couldn’t confirm receipt. Your details are still here. Try again, or call or text 864-367-9102.");
        return;
      }
      delivered = true;
      say("Your request was received. Reference: " + result.reference);
      form.reset();
      text.disabled = true;
      challenge.hidden = true;
      window.dispatchEvent(new CustomEvent("henson:quote-received"));
    } catch { say("We couldn’t confirm receipt. Your details are still here. Please try again, or call or text 864-367-9102."); }
    finally {
      if (!delivered) { token = ""; if (widget !== undefined) window.turnstile?.reset(widget); }
      busy = false;
    }
  });
  fetch("/api/estimate/config",{cache:"no-store",signal:AbortSignal.timeout(6000)}).then(r=>r.ok ? r.json() : null).then(data=>{
    config = data;
    if (!data?.enabled || !data.siteKey) {
      say("For now, please call or text your estimate request. Online sending is unavailable.");
      return;
    }
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => {
      if (!window.turnstile) { say("The security check didn’t load. Please call or text."); return; }
      web.hidden = false;
      say("");
      widget = window.turnstile.render(challenge,{sitekey:data.siteKey, action:"estimate",
        callback:(value)=>{token=value; web.disabled=false;},
        "expired-callback":()=>{token="";web.disabled=true;},
        "error-callback":()=>{token="";web.disabled=true;say("The security check couldn’t load. Please call or text.");}});
    };
    script.onerror = () => say("The security check didn’t load. Please call or text.");
    document.head.append(script);
  }).catch(()=>say("Online sending is unavailable. Please call or text."));
})();
