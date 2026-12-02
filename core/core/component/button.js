import { Wrapper, Icon } from "nystem-components";
import { createElement } from "react";

const types = {
  primary: "bg-blue-500 hover:bg-blue-500 text-white",
  secondary: "bg-gray-800 hover:bg-gray-700 text-gray-100 border border-gray-600",
  danger: "bg-red-700 hover:bg-red-600 text-white",
  warning: "bg-yellow-600 hover:bg-yellow-500 text-white",
  success: "bg-green-600 hover:bg-green-500 text-white",
  info: "btn",
  error: "btn",
  default: "bg-gray-800 hover:bg-gray-700 text-gray-100 border border-gray-600",
  light: "bg-gray-200 hover:bg-gray-300 text-gray-900 border border-gray-300",
  dark: "bg-gray-800 hover:bg-gray-700 text-gray-100 border border-gray-600",
  primaryDisabled: "bg-blue-400 cursor-not-allowed",
  secondaryDisabled: "bg-gray-600 text-white cursor-not-allowed",
  dangerDisabled: "bg-red-400 text-white cursor-not-allowed",
  warningDisabled: "bg-yellow-300 text-white cursor-not-allowed",
  infoDisabled: "btn",
  errorDisabled: "btn",
  defaultDisabled: "bg-gray-800 text-gray-500 border border-gray-700 cursor-not-allowed",
};

const sizes = {
  xs: "py-1 px-2 text-xs",
  sm: "py-1 px-2 text-sm",
  base: "py-2 px-4 text-base",
  lg: "py-4 px-6 text-lg",
  xl: "py-4 px-8 text-xl",
  "2xl": "py-4 px-8 text-xl2",
};

const Button = ({ onClick, className = [], type, size, disabled, renderAs, icon, ...props }) => {
  className = className instanceof Array ? [...className] : [className];

  if (type !== "plain") {
    className.push("rounded shadow-sm");
    className.push(sizes[size] || sizes.base);
    className.push(types[(type || "default") + (disabled ? "Disabled" : "")]);
  }
  if (icon) {
    props.title ||= typeof props.children === "string" ? props.children : undefined;
    props["aria-label"] ||= props.title;
    props.children = <Icon icon={icon} className="h-5 w-5" />;
    className.push("inline-flex items-center justify-center");
  }

  if (props.Component) return createElement(props.Component, { className, ...props });
  if (onClick)
    props.onClick = (e) => {
      e.preventDefault();
      onClick(e);
    };
  return <Wrapper renderAs={renderAs || "button"} className={className} {...props} />;
};
export default Button;
