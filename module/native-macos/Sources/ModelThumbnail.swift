import AppKit
import Metal
import SceneKit

private final class ModelParser: NSObject, XMLParserDelegate {
    let scene = SCNNode()
    private var objects: [String: SCNNode] = [:]
    private var object: SCNNode?
    private var objectID = ""
    private var vertices: [SIMD3<Float>] = []
    private var corners: [SCNVector3] = []
    private var normals: [SCNVector3] = []

    func parser(_ parser: XMLParser, didStartElement element: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String]) {
        switch element {
        case "object":
            object = SCNNode()
            objectID = attributes["id"] ?? ""
            vertices = []
            corners = []
            normals = []
        case "vertex":
            vertices.append(SIMD3(["x", "y", "z"].map { Float(attributes[$0] ?? "") ?? 0 }))
        case "triangle":
            let indices = ["v1", "v2", "v3"].compactMap { Int(attributes[$0] ?? "") }
            guard indices.count == 3, indices.allSatisfy(vertices.indices.contains) else { return }
            let points = indices.map { vertices[$0] }
            let normal = simd_cross(points[1] - points[0], points[2] - points[0])
            guard simd_length(normal) > 0 else { return }
            corners += points.map { SCNVector3($0) }
            normals += Array(repeating: SCNVector3(simd_normalize(normal)), count: 3)
        case "component":
            place(attributes, in: object)
        case "item":
            place(attributes, in: scene)
        default:
            break
        }
    }

    func parser(_ parser: XMLParser, didEndElement element: String, namespaceURI: String?, qualifiedName: String?) {
        guard element == "object", let object else { return }
        if !corners.isEmpty {
            let geometry = SCNGeometry(sources: [SCNGeometrySource(vertices: corners), SCNGeometrySource(normals: normals)],
                elements: [SCNGeometryElement(indices: Array(0..<Int32(corners.count)), primitiveType: .triangles)])
            geometry.firstMaterial?.diffuse.contents = NSColor(srgbRed: 0.55, green: 0.54, blue: 0.5, alpha: 1)
            geometry.firstMaterial?.isDoubleSided = true
            object.geometry = geometry
        }
        objects[objectID] = object
        self.object = nil
    }

    private func place(_ attributes: [String: String], in parent: SCNNode?) {
        guard let node = objects[attributes["objectid"] ?? ""]?.clone() else { return }
        let values = (attributes["transform"] ?? "").split(separator: " ").compactMap { Double($0) }.map { CGFloat($0) }
        if values.count == 12 {
            node.transform = SCNMatrix4(m11: values[0], m12: values[1], m13: values[2], m14: 0,
                m21: values[3], m22: values[4], m23: values[5], m24: 0,
                m31: values[6], m32: values[7], m33: values[8], m34: 0,
                m41: values[9], m42: values[10], m43: values[11], m44: 1)
        }
        parent?.addChildNode(node)
    }
}

private func embeddedThumbnail(_ file: URL, size: CGFloat) throws -> CGImage? {
    let relationships = try XMLDocument(data: systemData("/usr/bin/unzip", ["-p", file.path, "_rels/.rels"]))
    let type = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"
    guard let target = try relationships.nodes(forXPath: "//*[local-name()='Relationship'][@Type='\(type)']/@Target").first?.stringValue,
          let source = CGImageSourceCreateWithData(try systemData("/usr/bin/unzip",
              ["-p", file.path, target.hasPrefix("/") ? String(target.dropFirst()) : target]) as CFData, nil) else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: size
    ] as CFDictionary)
}

private func renderedThumbnail(_ file: URL, size: CGFloat) throws -> CGImage? {
    let model = ModelParser()
    let parser = XMLParser(data: try systemData("/usr/bin/unzip", ["-p", file.path, "3D/3dmodel.model"]))
    parser.delegate = model
    guard parser.parse(), !model.scene.childNodes.isEmpty else { return nil }
    let bounds = model.scene.boundingSphere
    guard bounds.radius > 0 else { return nil }
    let scene = SCNScene()
    scene.background.contents = NSColor.clear
    scene.rootNode.addChildNode(model.scene)
    let camera = SCNNode()
    camera.camera = SCNCamera()
    camera.camera?.usesOrthographicProjection = true
    camera.camera?.orthographicScale = Double(bounds.radius)
    camera.camera?.zNear = 0
    camera.camera?.zFar = Double(bounds.radius) * 4
    let distance = CGFloat(bounds.radius) * 2 / 3.0.squareRoot()
    camera.position = SCNVector3(bounds.center.x + distance, bounds.center.y - distance, bounds.center.z + distance)
    camera.look(at: bounds.center, up: SCNVector3(0, 0, 1), localFront: SCNVector3(0, 0, -1))
    scene.rootNode.addChildNode(camera)
    let renderer = SCNRenderer(device: MTLCreateSystemDefaultDevice())
    renderer.scene = scene
    renderer.pointOfView = camera
    renderer.autoenablesDefaultLighting = true
    return renderer.snapshot(atTime: 0, with: CGSize(width: size, height: size), antialiasingMode: .multisampling4X)
        .cgImage(forProposedRect: nil, context: nil, hints: nil)
}

func modelThumbnail(_ file: URL, size: CGFloat) -> CGImage? {
    (try? embeddedThumbnail(file, size: size)) ?? (try? renderedThumbnail(file, size: size))
}
