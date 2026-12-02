import { useState, useEffect, useRef } from "react";
import app from "nystem";
import { Wrapper } from "nystem-components";
import { Droppable, Draggable } from "./myDnd";
import DragAndDropListContext from "./listContext";

const DragAndDropSortable = ({ Component, items = [], setValue, handle, type, className, direction }) => {
  const [droppableId] = useState(app.uuid());
  const current = useRef();
  current.current = { items, setValue };

  useEffect(() => {
    const onDragEnd = (result) => {
      if (!result.destination.droppableId) return;

      const value = current.current.items.map((item) => item.id);
      let updated = false;

      if (result.source.droppableId === droppableId) {
        value.splice(result.source.index, 1);
        updated = true;
      }

      if (result.destination.droppableId === droppableId) {
        value.splice(result.destination.index, 0, result.draggableId);
        updated = true;
      }

      if (updated) current.current.setValue(value);
    };

    app.on("dragAndDropOnDragEnd", onDragEnd);
    return () => {
      app.off("dragAndDropOnDragEnd", onDragEnd);
    };
  }, [droppableId]);

  return (
    <Droppable droppableId={droppableId} type={type} direction={direction}>
      {(provided) => (
        <Wrapper className={className} {...provided.droppableProps} ref={provided.innerRef}>
          {items.map((item, index) => (
            <Draggable key={item.id} draggableId={item.id} index={index}>
              {(provided) => {
                if (handle)
                  return (
                    <div ref={provided.innerRef} {...provided.draggableProps} style={provided.draggableProps.style}>
                      <DragAndDropListContext.Provider value={provided.dragHandleProps}>
                        <Component {...item} key={item.key} />
                      </DragAndDropListContext.Provider>
                    </div>
                  );

                return (
                  <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    style={provided.draggableProps.style}
                  >
                    <Component {...item} key={item.key} />
                  </div>
                );
              }}
            </Draggable>
          ))}
          {provided.placeholder}
        </Wrapper>
      )}
    </Droppable>
  );
};

export default DragAndDropSortable;
