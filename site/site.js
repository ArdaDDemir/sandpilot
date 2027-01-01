const video = document.querySelector("video");
const steps = [...document.querySelectorAll(".route a")];
const starts = steps.map((step) => Number(step.dataset.start));

const showPosition = () => {
  // A seek can end a moment before the requested time.
  const current = starts.findLastIndex((start) => start <= video.currentTime + 0.05);

  steps.forEach((step, index) => {
    step.parentElement.classList.toggle("passed", index < current);
    step.toggleAttribute("aria-current", index === current);
  });
};

steps.forEach((step, index) => {
  // Without this script the links open the video file at the same moment.
  step.addEventListener("click", (event) => {
    event.preventDefault();
    video.currentTime = starts[index];
    video.play().catch(() => {});
  });
});

video.addEventListener("timeupdate", showPosition);
video.addEventListener("seeking", showPosition);

if (navigator.clipboard) {
  for (const block of document.querySelectorAll("pre")) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy commands";
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(block.textContent);
        button.textContent = "Copied";
      } catch {
        button.textContent = "Select the text to copy it";
      }
      setTimeout(() => {
        button.textContent = "Copy commands";
      }, 2500);
    });
    block.after(button);
  }
}
