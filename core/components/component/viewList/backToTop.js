import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import app from "nystem";
import { Wrapper, Icon } from "nystem-components";
import { getScrollParent } from "./dynamicInfinite";

const ViewListBackToTop = ({ model }) => {
  const ref = useRef();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const parent = getScrollParent(ref.current);
    const onScroll = () => setVisible((parent === window ? window.scrollY : parent.scrollTop) > 0);
    onScroll();
    parent.addEventListener("scroll", onScroll, { passive: true });
    return () => parent.removeEventListener("scroll", onScroll);
  }, []);

  const button = (
    <Wrapper
      ref={ref}
      renderAs="button"
      type="button"
      aria-label={app.t("Back to top")}
      title={app.t("Back to top")}
      tabIndex={visible ? 0 : -1}
      onClick={() => {
        const parent = getScrollParent(ref.current);
        const from = Math.min(
          parent === window ? window.scrollY : parent.scrollTop,
          parent === window ? window.innerHeight : parent.clientHeight,
        );
        const start = performance.now();
        const step = (now) => {
          const progress = Math.min(1, (now - start) / 200);
          parent.scrollTo({ top: from * (1 - progress) ** 3, behavior: "instant" });
          if (progress < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }}
      className={[!visible && "invisible", model.className]}
    >
      <Icon icon="arrow-up" className={model.classNameIcon} />
    </Wrapper>
  );

  const target = model.renderIn && document.querySelector(model.renderIn);
  return target ? createPortal(button, target) : button;
};

export default ViewListBackToTop;
