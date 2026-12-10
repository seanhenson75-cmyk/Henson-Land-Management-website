(() => {
  const data = document.currentScript?.dataset;
  if (!data) return;
  const id = "AW-17792764231";
  if (!window.gtag) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function(){window.dataLayer.push(arguments);};
    window.gtag("js",new Date());
    window.gtag("config",id);
    const tag=document.createElement("script");
    tag.async=true;
    tag.src="https://www.googletagmanager.com/gtag/js?id="+id;
    document.head.append(tag);
  }
  function count(label) { if (label) window.gtag("event","conversion",{send_to:id+"/"+label}); }
  window.addEventListener("henson:quote-received", () => count(data.quote));
  window.addEventListener("henson:text-intent", () => count(data.text));
  document.addEventListener("click", (event) => {
    const href=event.target.closest?.("a[href]")?.getAttribute("href") || "";
    if (/^tel:\+?1?8643679102$/.test(href)) count(data.call);
    else if (/^sms:\+?1?8643679102(?:[?&]|$)/.test(href)) count(data.text);
  });
})();
