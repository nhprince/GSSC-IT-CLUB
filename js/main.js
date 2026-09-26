(() => {
  "use strict";

  // ---------- Sticky nav background on scroll ----------

  const nav = document.getElementById("siteNav");
  const onScroll = () => {
    nav.classList.toggle("scrolled", window.scrollY > 12);
  };
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // ---------- Mobile menu ----------

  const mobileMenu = document.getElementById("mobileMenu");
  const menuOpenBtn = document.getElementById("menuOpenBtn");
  const menuCloseBtn = document.getElementById("menuCloseBtn");

  function openMenu() {
    mobileMenu.classList.add("open");
    menuOpenBtn.setAttribute("aria-expanded", "true");
    document.body.style.overflow = "hidden";
  }

  function closeMenu() {
    mobileMenu.classList.remove("open");
    menuOpenBtn.setAttribute("aria-expanded", "false");
    document.body.style.overflow = "";
  }

  menuOpenBtn.addEventListener("click", openMenu);
  menuCloseBtn.addEventListener("click", closeMenu);
  document.querySelectorAll(".js-mobile-link").forEach((link) => {
    link.addEventListener("click", closeMenu);
  });

  // ---------- Scroll reveal ----------

  const revealEls = document.querySelectorAll(".reveal");

  if ("IntersectionObserver" in window && revealEls.length) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach((el) => observer.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("in-view"));
  }

  // ---------- FAQ accordion ----------

  document.querySelectorAll(".faq-item").forEach((item) => {
    const question = item.querySelector(".faq-question");
    question.addEventListener("click", () => {
      const isOpen = item.classList.contains("open");
      item.parentElement.querySelectorAll(".faq-item").forEach((el) => el.classList.remove("open"));
      if (!isOpen) item.classList.add("open");
    });
  });

  // ---------- Magnetic buttons (subtle, desktop-only via pointer:fine) ----------

  if (window.matchMedia("(pointer: fine)").matches) {
    document.querySelectorAll(".js-magnetic").forEach((btn) => {
      btn.addEventListener("mousemove", (e) => {
        const rect = btn.getBoundingClientRect();
        const x = e.clientX - rect.left - rect.width / 2;
        const y = e.clientY - rect.top - rect.height / 2;
        btn.style.setProperty("--btn-x", `${x * 0.18}px`);
        btn.style.setProperty("--btn-y", `${y * 0.35}px`);
      });
      btn.addEventListener("mouseleave", () => {
        btn.style.setProperty("--btn-x", "0px");
        btn.style.setProperty("--btn-y", "0px");
      });
    });
  }

  // ---------- Footer year ----------

  const yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();
})();
