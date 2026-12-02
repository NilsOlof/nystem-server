// Same as react-beautiful-dnd but more levels than 2

import React, { useState, useRef, useEffect, useContext, useMemo } from "react";
import app from "nystem";

const MyDragAndDropContext = React.createContext();

export const DragDropContext = ({ children, onDragEnd }) => {
  const event = app.addeventhandler();

  useEffect(() => {
    event.on("onDragEnd", onDragEnd);
  }, [event, onDragEnd]);

  return <MyDragAndDropContext.Provider value={{ event, parents: [] }}>{children}</MyDragAndDropContext.Provider>;
};

const styleDraggableItem = {
  boxSizing: "border-box",
  opacity: null,
  pointerEvents: "none",
  position: "fixed",
  transform: null,
  transition: "opacity 0.2s cubic-bezier(0.2, 0, 0, 1)",
  zIndex: 4500,
};
const offsetStyle = {
  transform: "translate(0px,0px)",
  transition: "transform 0.33s cubic-bezier(.2,1,.1,1), opacity 0.33s cubic-bezier(.2,1,.1,1)",
};

const axes = {
  vertical: {
    pos: "y",
    size: "height",
    padding: "paddingBottom",
    middle: (size, { m42 }) => size.top + size.height / 2 - m42,
    translate: ({ height }) => `translate(0px, ${height}px)`,
  },
  horizontal: {
    pos: "x",
    size: "width",
    padding: "paddingRight",
    middle: (size, { m41 }) => size.left + size.width / 2 - m41,
    translate: ({ width }) => `translate(${width}px, 0px)`,
  },
};

export const Droppable = ({ droppableId, type, children, isDropDisabled, direction = "vertical" }) => {
  const axis = axes[direction];
  const [style, setStyle] = useState(null);
  const innerRef = useRef();
  const styleRef = useRef();
  styleRef.current = style;

  const context = useContext(MyDragAndDropContext);

  const { event } = context;

  const provided = { droppableProps: { style: style || offsetStyle }, innerRef };

  const parents = useMemo(
    () => [...context.parents, ...(context.droppableId ? [context.droppableId] : [])],
    [context.droppableId, context.parents],
  );

  useEffect(() => {
    if (isDropDisabled) return;

    const padding = parseInt(window.getComputedStyle(innerRef.current)[axis.padding], 10);

    let size;
    const stop = (result) => {
      setStyle(null);
      const { x, y } = result.pos;

      if (y < size.top || y > size.bottom || x < size.left || x > size.right) return;

      if (result.destination.parents.includes(droppableId)) return;

      return { ...result, destination: { ...result.destination, droppableId, parents } };
    };

    const move = (result) => {
      if (!innerRef.current) return;

      size = innerRef.current.getBoundingClientRect();
      const { x, y } = result;

      if (y < size.top || y > size.bottom || x < size.left || x > size.right) return;

      if (result.parents.includes(droppableId)) return;

      return { ...result, over: droppableId, parents };
    };

    const over = (result) => {
      if (!innerRef.current) return;

      if (result.over !== droppableId) {
        if (styleRef.current) setStyle(null);
        return;
      }
      if (!styleRef.current) setStyle({ ...offsetStyle, [axis.padding]: padding + result[axis.size] });
    };

    event.on(`${type}Over`, over);
    event.on(`${type}Move`, move);
    event.on(`${type}Stop`, 100, stop);
    return () => {
      event.off(`${type}Over`, over);
      event.off(`${type}Move`, move);
      event.off(`${type}Stop`, stop);
    };
  }, [axis, droppableId, event, isDropDisabled, parents, type]);

  return (
    <MyDragAndDropContext.Provider value={{ ...context, parents, droppableId, isDropDisabled, type, axis }}>
      {children(provided, { isDraggingOver: !!style })}
    </MyDragAndDropContext.Provider>
  );
};

export const Draggable = ({
  draggableId,
  index,
  children,
  minHeight = 0,
  limit = {},
  onMove,
  onEnd,
  transform = "scale(1.01,1.15)",
}) => {
  const [style, setStyle] = useState(null);
  const innerRef = useRef();
  const { event, droppableId, isDropDisabled, type, axis } = useContext(MyDragAndDropContext);

  const middle = () =>
    axis.middle(innerRef.current.getBoundingClientRect(), new DOMMatrix(getComputedStyle(innerRef.current).transform));

  useEffect(() => {
    if (isDropDisabled) return;

    let currentStyle = null;

    let offsetStyleSet = null;
    const start = (props) => {
      currentStyle = null;

      if (props.draggableId === draggableId) return;

      offsetStyleSet = { ...offsetStyle, transform: axis.translate(props) };
      currentStyle = offsetStyle;
    };

    const move = (pos) => {
      if (!currentStyle) return;

      if (pos[axis.pos] < middle() && droppableId === pos.over) {
        if (currentStyle === offsetStyleSet) return;
        currentStyle = offsetStyleSet;
      } else {
        if (currentStyle === offsetStyle) return;
        currentStyle = offsetStyle;
      }
      setStyle(currentStyle);
    };

    event.on(`${type}Start`, start);
    event.on(`${type}Over`, move);
    return () => {
      event.off(`${type}Start`, start);
      event.off(`${type}Over`, move);
    };
  }, [axis, droppableId, draggableId, event, isDropDisabled, type]);

  useEffect(() => {
    if (isDropDisabled) return;

    const stop = (result) => {
      if (result.draggableId === draggableId) return;
      setStyle(null);
      const { destination, source } = result;

      if (!innerRef.current) return;
      if (destination.droppableId !== droppableId) return;
      const position = source.droppableId === droppableId && index > source.index ? index - 1 : index;
      if (destination.index > position) return;
      if (result.pos[axis.pos] < middle()) return;

      return { ...result, destination: { ...result.destination, index: position + 1 } };
    };

    event.on(`${type}Stop`, stop);
    return () => {
      event.off(`${type}Stop`, stop);
    };
  }, [axis, droppableId, draggableId, event, index, isDropDisabled, type]);

  const setStyles = (element, styles) =>
    Object.entries(styles).forEach(([prop, val]) => {
      element.style[prop] = val;
    });

  const onPointerDown = (e) => {
    if (e.button !== 0) return;

    const touch = e.pointerType === "touch";
    const baseProps = JSON.parse(JSON.stringify(innerRef.current.getBoundingClientRect()));

    const style = { ...styleDraggableItem, ...baseProps };
    minHeight = parseInt(minHeight, 10);
    style.height = style.height < minHeight ? minHeight : style.height;

    const movingState = {
      x: e.clientX - style.left,
      y: e.clientY - style.top,
      height: style.height,
      width: style.width,
      draggableId,
      droppableId,
      index,
      type,
    };
    let pos = false;
    const clonedElement = innerRef.current.cloneNode(true);
    const start = { clientX: e.clientX, clientY: e.clientY };
    let last = start;
    let pressed = !touch;
    let frame;

    const moveTo = (e) => {
      last = e;
      if (!pos) {
        document.body.style.userSelect = "none";
        document.body.appendChild(clonedElement);
        setStyles(clonedElement, style);
        clonedElement.style.width = `${baseProps.width}px`;
        event.event(`${type}Start`, movingState);
      }

      pos = {
        x: e.clientX - movingState.x,
        y: e.clientY - movingState.y,
        height: style.height,
        width: style.width,
        parents: [],
      };

      if (!movingState.refx) {
        movingState.refx = pos.x;
        movingState.refy = pos.y;
      }
      const { left, right, top, bottom } = limit;
      const x = pos.x - movingState.refx + left;

      if (left !== undefined && x < 0) pos.x = movingState.refx - left;
      if (right !== undefined && x > right + left) pos.x = movingState.refx + right;

      if (top !== undefined && movingState.refy - pos.y > -top) pos.y = movingState.refy + top;
      if (bottom !== undefined && movingState.refy - pos.y < -bottom) pos.y = movingState.refy + bottom;

      setStyles(clonedElement, { top: `${pos.y}px`, left: `${pos.x}px`, transform });
      setStyle({ display: "none" });

      if (onMove) onMove({ x: pos.x - movingState.refx, y: pos.y - movingState.refy });

      event.event(`${type}Move`, pos).then((query) => event.event(`${type}Over`, query));
    };

    const edgeSpeed = (point, min, max) => (point < min + 48 ? -12 : point > max - 48 ? 12 : 0);
    const autoScroll = () => {
      for (
        let element = document.elementFromPoint(last.clientX, last.clientY);
        element;
        element = element.parentElement
      ) {
        const { overflowX, overflowY } = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const x = /auto|scroll/.test(overflowX) && element.scrollWidth > element.clientWidth;
        const y = /auto|scroll/.test(overflowY) && element.scrollHeight > element.clientHeight;
        const dx = x ? edgeSpeed(last.clientX, rect.left, rect.right) : 0;
        const dy = y ? edgeSpeed(last.clientY, rect.top, rect.bottom) : 0;
        if (dx || dy) {
          element.scrollBy(dx, dy);
          moveTo(last);
          break;
        }
      }
      frame = requestAnimationFrame(autoScroll);
    };

    const pressTimer =
      touch &&
      setTimeout(() => {
        pressed = true;
        navigator.vibrate?.(20);
        moveTo(start);
        frame = requestAnimationFrame(autoScroll);
      }, 400);

    const pointerMove = (e) => {
      const distance = Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY);
      if (!pressed) {
        if (distance > 8) pointerUp();
        return;
      }
      if (!pos && distance < 3) return;
      if (!pos) frame = requestAnimationFrame(autoScroll);
      moveTo(e);
    };

    const blockTouch = (e) => {
      if (pressed) e.preventDefault();
    };

    const pointerUp = (e) => {
      const cancelled = e?.type === "pointercancel";
      clearTimeout(pressTimer);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", pointerMove);
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("pointercancel", pointerUp);
      window.removeEventListener("touchmove", blockTouch);
      window.removeEventListener("contextmenu", blockTouch);

      if (!pos) return;

      document.body.removeChild(clonedElement);
      document.body.style.userSelect = "auto";

      if (onEnd && !cancelled) onEnd({ x: pos.x - movingState.refx, y: pos.y - movingState.refy });

      event
        .event(`${type}Stop`, {
          combine: null,
          destination: { index: 0, parents: [] },
          draggableId,
          mode: "FLUID",
          reason: cancelled ? "CANCEL" : "DROP",
          source: { index, droppableId },
          type,
          pos,
        })
        .then((data) => {
          setStyle(null);
          if (!cancelled) return event.event("onDragEnd", { ...data, pos: undefined });
        });

      pos = false;
    };

    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("pointercancel", pointerUp);
    if (!touch) return;
    window.addEventListener("touchmove", blockTouch, { passive: false });
    window.addEventListener("contextmenu", blockTouch);
  };

  const onDragStart = (e) => {
    e.preventDefault();
  };

  if (style && style.display === "none") return null;

  const provided = {
    draggableProps: { style },
    dragHandleProps: { onPointerDown, onDragStart, draggable: false, role: "button", style: {} },
    innerRef,
  };
  return children(provided, {});
};

export default () => {};
